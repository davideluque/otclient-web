// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { createKeyboard } from '../lib/keyboard';
import { takesKeys } from '../lib/typing';

// Safari on a Mac gives a button no focus when it is clicked: every key then comes from the page itself.
describe('keys while a window is open and the focus is outside it', () => {
  const ends: (() => void)[] = [];
  afterEach(() => { ends.splice(0).forEach(end => end()); document.body.replaceChildren(); });
  function start() {
    const did: string[] = [];
    ends.push(bindDesktopShortcuts(number => did.push('hotkey ' + number), () => did.push('chat'), () => did.push('stop'),
      { press: binding => did.push(binding === 'action:next-set' ? 'set' : binding === 'action:attack' ? 'monster' : binding) }));
    const keyboard = createKeyboard({ blocked: takesKeys, onTurn: () => did.push('turn') });
    ends.push(keyboard.destroy);
    const send = (type: string, code: string, init: KeyboardEventInit = {}) =>
      document.body.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init }));
    const add = (className: string) => { const el = document.body.appendChild(document.createElement('div')); el.className = className; return el; };
    const keys = () => {
      for (const code of ['Digit1', 'Space', 'Enter', 'KeyR']) { send('keydown', code); send('keyup', code); }
      send('keydown', 'ArrowUp', { ctrlKey: true }); send('keyup', 'ArrowUp');
      send('keydown', 'KeyW'); const walks = keyboard.heldDirection !== null; send('keyup', 'KeyW');
      return [...did.splice(0), ...walks ? ['walk'] : [], ...keyboard.takeTaps().length ? ['tap'] : []];
    };
    return { did, keyboard, send, add, keys };
  }
  const all = ['hotkey 0', 'monster', 'chat', 'set', 'turn', 'walk', 'tap'];

  it.each(['settings-pane open', 'shop-pane', 'trade-pane', 'text-window open', 'changelog-pane open', 'list-window open', 'map-screen', 'full-chat open'])(
    'none reaches the game behind %s, and all do once it is closed', name => {
      const { add, keys } = start(), pane = add(name);
      expect(keys()).toEqual([]);
      pane.remove();
      expect(keys()).toEqual(all);
    });

  it('counts a window that is only hidden as closed', () => {
    const { add, keys } = start();
    add('settings-pane'); add('text-window'); add('changelog-pane'); add('shop-pane').hidden = true;
    expect(keys()).toEqual(all);
  });

  it('leaves the hotkeys alone beside a bag, the battle list and the friends', () => {
    const { add, keys } = start();
    for (const name of ['container-pane', 'battle-list', 'inventory-pane open']) add(name);
    expect(keys()).toEqual(all);
    add('vip-list open'); // Nobody attacks from the list of friends, wherever the focus is.
    expect(keys()).toEqual(all.filter(did => did !== 'monster'));
  });

  it('stands still when a window opens while a key is held, and forgets a tap made behind it', () => {
    const { keyboard, send, add } = start();
    send('keydown', 'KeyW'); expect(keyboard.heldDirection).not.toBeNull();
    const pane = add('settings-pane open');
    expect(keyboard.heldDirection).toBeNull();
    send('keyup', 'KeyW'); expect(keyboard.takeTaps()).toEqual([]);
    pane.remove();
    expect([keyboard.heldDirection, keyboard.takeTaps()]).toEqual([null, []]);
  });

  it('presses no button of the game behind a window, but the ones in it', () => {
    const { did, add } = start(), press = (el: HTMLElement, code: string) => {
      const event = new KeyboardEvent('keydown', { code, key: code === 'Space' ? ' ' : code, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const attack = add('touch-hotkeys').appendChild(document.createElement('button'));
    for (const name of ['shop-pane', 'changelog-pane open']) {
      const pane = add(name), own = pane.appendChild(document.createElement('button'));
      expect([press(attack, 'Space'), press(attack, 'Enter'), press(own, 'Space'), press(own, 'Enter')], name).toEqual([true, true, false, false]);
      pane.remove();
    }
    expect(did).toEqual([]);
  });

  it('opens the chat with Enter when Settings left the focus on the menu button', () => {
    const { did, add } = start(), menu = document.body.appendChild(document.createElement('button'));
    menu.className = 'game-menu-btn';
    const press = (code: string) => menu.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
    press('Enter'); expect(did).toEqual([]); // On a TV its remote presses the button.
    document.documentElement.classList.add('computer');
    press('Enter'); expect(did).toEqual(['chat']);
    const pane = add('game-menu-pane open');
    press('Enter'); expect(did).toEqual(['chat']);
    pane.remove();
    press('Tab'); press('Enter'); expect(did).toEqual(['chat']);
    document.documentElement.classList.remove('computer');
  });

  it.each(['settings-pane open', 'shop-pane', 'list-window open', 'map-screen'])('closes %s with one Escape from outside, and stops nothing', name => {
    const { did, send, add } = start(), pane = add(name), close = pane.appendChild(document.createElement('button'));
    close.className = 'gp-close'; close.onclick = () => { did.push('closed'); pane.remove(); };
    send('keydown', 'Escape'); send('keydown', 'Escape', { repeat: true });
    expect(did).toEqual(['closed']);
    send('keydown', 'Escape');
    expect(did).toEqual(['closed', 'stop']);
  });

  it('leaves Escape to whoever closes the windows', () => {
    const { did, send, add } = start();
    add('trade-pane'); send('keydown', 'Escape');
    expect(did).toEqual(['stop']);
  });

  it('gives the keys back when the chat closes with the focus still on its button', () => {
    const { add } = start(), chat = add('quick-chat open'), send = chat.appendChild(document.createElement('button'));
    chat.setAttribute('role', 'dialog');
    expect(takesKeys(send)).toBe(true);
    chat.classList.remove('open');
    expect(takesKeys(send)).toBe(false);
  });
});
