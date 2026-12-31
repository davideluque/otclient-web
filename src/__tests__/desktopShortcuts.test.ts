// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { createDrafts } from '../lib/chat/drafts';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { createKeyboard, Diagonal } from '../lib/keyboard';
import { createVipList } from '../lib/vipList';
import { back } from '../lib/gamepad/focus';
import { paneSlot } from '../lib/openPanes';
import { saveDeviceSetting } from '../lib/deviceSettings';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { placeOf } from '../lib/keyMap';
import { bindDesktopShortcuts, shortcutFor } from '../lib/jamera/desktopShortcuts';

describe('desktop shortcuts', () => {
  it('uses physical codes and keeps modified keys, repeats and text editing available', () => {
    expect(['F1','F2','F6','F7','Enter','F10','KeyX'].map(code => shortcutFor(code)))
      .toEqual([0,1,5,null,'chat','help',null]);
    expect(shortcutFor('Ctrl+F1')).toBeNull();
    expect(['Digit1','Digit2','Digit6','Digit7','Digit0','Numpad1'].map(code => shortcutFor(code)))
      .toEqual([0,1,5,null,null,null]);
    expect(['Digit1','Digit6','Digit7','F1','KeyR','Enter'].map(code => shortcutFor('Shift+' + code)))
      .toEqual([6,11,null,null,null,'stay']);
    expect([shortcutFor('KeyR'), shortcutFor('KeyR',true), shortcutFor('KeyR',false,true)]).toEqual(['action:next-set',null,null]);
    expect(shortcutFor('Ctrl+KeyR')).toBeNull(); // Ctrl or Cmd + R loads the page again.
    expect(shortcutFor('KeyQ')).toBeNull(); // It walks.
    expect(shortcutFor('Ctrl+Shift+Digit1')).toBeNull();
    expect(shortcutFor('Ctrl+Digit1')).toBeNull(); // Ctrl or Cmd + 1 is the browser's.
    expect(shortcutFor('Enter',true)).toBeNull();
    expect(shortcutFor('F10',false,true)).toBeNull();
  });

  it('maps a bare Escape to stop and leaves modified or repeating Escape alone', () => {
    expect(shortcutFor('Escape')).toBe('stop');
    expect(shortcutFor('Ctrl+Escape')).toBeNull();
    expect(shortcutFor('Escape',true)).toBeNull();
    expect(shortcutFor('Escape',false,true)).toBeNull();
  });
});

it('Alt + physical Q loots once, never walks on repeat or release, and leaves typing alone', () => {
  const keys = createKeyboard({ hotkey: e => !!characterHotkeys.keys.binding(placeOf(e)) }), loot = vi.fn();
  const off = bindDesktopShortcuts(vi.fn(), vi.fn(), undefined, { press: loot });
  const field = document.body.appendChild(document.createElement('input'));
  const press = (target: HTMLElement, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyQ', key: 'œ', altKey: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const up = () => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
  expect(press(field)).toBe(false);
  expect(loot).not.toHaveBeenCalled();
  expect(press(document.body)).toBe(true);
  press(document.body, { repeat: true });
  press(document.body, { repeat: true, altKey: false });
  expect(keys.heldDirection).toBeNull();
  up();
  expect(keys.takeTaps()).toEqual([]);
  press(document.body, { altKey: false });
  expect(keys.heldDirection).toBe(Diagonal.NorthWest);
  up();
  expect(loot).toHaveBeenCalledTimes(1);
  expect(loot).toHaveBeenCalledWith('action:loot-nearby', false);
  field.remove();
  off();
  keys.destroy();
});

describe('Space', () => {
  function start() {
    const next = vi.fn(), off = bindDesktopShortcuts(() => {}, () => {}, undefined, { press: binding => { if (binding === 'action:attack') next(); } });
    const send = (type: string, el: HTMLElement, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true, ...init });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '') => {
      const el = document.body.appendChild(document.createElement(tag));
      el.className = className;
      return el;
    };
    return { next, send, add, off: () => { off(); document.body.replaceChildren(); } };
  }

  it('attacks the next monster once for each press, without scrolling', () => {
    const { next, send, off } = start();
    expect(send('keydown', document.body)).toBe(true);
    expect(send('keydown', document.body, { repeat: true })).toBe(true);
    expect(send('keyup', document.body)).toBe(true);
    expect(next).toHaveBeenCalledTimes(1);
    send('keydown', document.body);
    expect(next).toHaveBeenCalledTimes(2);
    for (const keys of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) send('keydown', document.body, keys);
    expect(next).toHaveBeenCalledTimes(2);
    off();
  });

  it('is only a space while somebody types', () => {
    const { next, send, add, off } = start(), field = add('input');
    expect(send('keydown', field)).toBe(false);
    expect(send('keydown', field, { repeat: true })).toBe(false);
    expect(send('keyup', field)).toBe(false);
    expect(next).not.toHaveBeenCalled();
    off();
  });

  it('never presses a button that a click left in focus, but one the player went to with Tab', () => {
    const { next, send, add, off } = start(), button = add('button');
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect([send('keydown', button), send('keyup', button)]).toEqual([true, true]);
    expect(next).toHaveBeenCalledTimes(1);
    button.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', bubbles: true }));
    expect([send('keydown', button), send('keyup', button)]).toEqual([false, false]);
    expect(next).toHaveBeenCalledTimes(1);
    off();
  });

  it('belongs to a window, a question or the menu while one is open', () => {
    const { next, send, add, off } = start();
    for (const name of ['action-sheet-backdrop', 'death-dialog', 'full-chat open', 'game-menu-pane open']) {
      const open = add('div', name), button = open.appendChild(document.createElement('button'));
      expect(send('keydown', button), name).toBe(false);
      open.remove();
    }
    expect(next).not.toHaveBeenCalled();
    off();
  });
});

it('I and M open the inventory and the map, but not while somebody types or something else is open', () => {
  const inventory = vi.fn(), map = vi.fn(), off = bindDesktopShortcuts(() => {}, () => {}, undefined, {
    press(binding) { if (binding === 'action:inventory') inventory(); if (binding === 'action:map') map(); },
  });
  const press = (el: HTMLElement, init: KeyboardEventInit = {}) => {
    for (const code of ['KeyI', 'KeyM']) el.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init }));
    return [inventory.mock.calls.length, map.mock.calls.length];
  };
  const field = document.body.appendChild(document.createElement('input'));
  expect(press(field)).toEqual([0, 0]);
  field.remove();
  for (const keys of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }]) expect(press(document.body, keys)).toEqual([0, 0]);
  for (const name of ['game-menu-pane open', 'vip-list open', 'action-sheet-backdrop', 'death-dialog', 'full-chat open', 'settings-pane open', 'map-screen']) {
    const open = document.body.appendChild(document.createElement('div'));
    open.className = name;
    expect(press(document.body), name).toEqual([0, 0]);
    open.remove();
  }
  expect(press(document.body)).toEqual([1, 1]);
  off();
});

describe('the number keys', () => {
  it('press the hotkeys by their place on the keyboard, and are only numbers while somebody types', () => {
    const hotkey = vi.fn();
    const off = bindDesktopShortcuts(hotkey, () => {});
    const field = document.body.appendChild(document.createElement('input'));
    const press = (el: HTMLElement, key: string) => {
      const event = new KeyboardEvent('keydown',{code:'Digit1',key,bubbles:true,cancelable:true});
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press(document.body,'&')).toBe(true); // A French keyboard.
    expect(hotkey).toHaveBeenCalledWith(0);
    expect(press(field,'1')).toBe(false);
    expect(hotkey).toHaveBeenCalledTimes(1);
    field.remove();
    // The big chat, a menu and the question after a death have the keys, wherever the focus is.
    for (const name of ['full-chat open', 'action-sheet-backdrop', 'death-dialog']) {
      const open = document.body.appendChild(document.createElement('div'));
      open.className = name;
      const button = open.appendChild(document.createElement('button'));
      press(button,'1'); press(document.body,'1');
      expect(hotkey, name).toHaveBeenCalledTimes(1);
      open.remove();
    }
    // The big chat is part of the page from the start: closed, it takes nothing.
    const drafts = createDrafts(), chat = createChatPresentation({chatManager:new ChatManager(),drafts,protocol:new GameProtocol(),sendPacket:() => {}});
    press(document.body,'1');
    expect(hotkey).toHaveBeenCalledTimes(2);
    chat.openFull();
    press(document.body,'1');
    expect(hotkey).toHaveBeenCalledTimes(2);
    chat.destroy();
    // Battle stands beside the game: after a click on a monster the hotkeys work at once.
    const battle = document.body.appendChild(document.createElement('div'));
    battle.className = 'battle-list';
    battle.dataset.padInput = '';
    press(battle.appendChild(document.createElement('button')),'1');
    expect(hotkey).toHaveBeenCalledTimes(3);
    battle.remove();
    off();
  });
});

it.each([[false, 'Click   Walk, use, open or close, attack, talk', 'Right-click   Menu of a tile or an item'],
  [true, 'Click   Walk there', 'Ctrl or Cmd + click   Menu of a tile or an item']])('F10 says what the mouse does, classic %s', (classic, ...lines) => {
  saveDeviceSetting('classicControls', classic);
  const off = bindDesktopShortcuts(() => {}, () => {});
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F10', key: 'F10' }));
  const text = document.querySelector('dialog')!.textContent!.split('\n');
  expect(text).toEqual(expect.arrayContaining([...lines, 'Drag   Move the whole pile (Shift: one, Ctrl or Cmd: ask)']));
  off();
  saveDeviceSetting('classicControls', false);
});

describe('Escape stop binding', () => {
  it('fires stop on the game screen but not while an action sheet is open', () => {
    const stop = vi.fn();
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape'}));
    expect(stop).toHaveBeenCalledTimes(1);
    const sheet = document.createElement('div');
    sheet.className = 'action-sheet-backdrop';
    document.body.appendChild(sheet);
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape'}));
    expect(stop).toHaveBeenCalledTimes(1);
    sheet.remove();
    off();
  });

  const esc = () => new KeyboardEvent('keydown',{code:'Escape',key:'Escape',bubbles:true,cancelable:true});

  it('closes an open VIP list without stopping combat', () => {
    const stop = vi.fn();
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    const vip = createVipList({ onAdd() {}, onRemove() {} });
    vip.open();
    document.body.dispatchEvent(esc());
    expect(vip.el.classList.contains('open')).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    // Nothing open any more: the next Escape stops.
    document.body.dispatchEvent(esc());
    expect(stop).toHaveBeenCalledTimes(1);
    vip.destroy();
    off();
  });

  it('closes the small chat first, with one press also out of its field', () => {
    const stop = vi.fn();
    const protocol = new GameProtocol();
    const chat = createChatPresentation({ chatManager: new ChatManager(), protocol, sendPacket: () => {}, drafts: createDrafts() });
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    chat.openQuick(true);
    document.activeElement!.dispatchEvent(esc());
    expect([chat.mode, document.activeElement, stop.mock.calls.length]).toEqual(['glance', document.body, 0]);
    chat.openQuick();
    document.body.dispatchEvent(esc());
    expect([chat.mode, stop.mock.calls.length]).toEqual(['glance', 0]);
    document.body.dispatchEvent(esc());
    expect(stop).toHaveBeenCalledTimes(1);
    chat.destroy();
    off();
  });

  it('closes the pane that was opened last, wherever the focus is', () => {
    const stop = vi.fn(), closed: string[] = [];
    const chat = createChatPresentation({ chatManager: new ChatManager(), protocol: new GameProtocol(), sendPacket: () => {}, drafts: createDrafts() });
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    const trade = paneSlot(() => { closed.push('trade'); trade.set(false); });
    chat.openQuick(true); // Somebody writes, and then a trade is offered.
    trade.set(true);
    document.activeElement!.dispatchEvent(esc());
    expect([closed, chat.mode]).toEqual([['trade'], 'quick']);
    (document.querySelector('.quick-chat-input-row button') as HTMLButtonElement).focus();
    document.activeElement!.dispatchEvent(esc());
    expect([chat.mode, stop.mock.calls.length]).toEqual(['glance', 0]);
    chat.destroy();
    off();
  });

  it('closes one thing of the big chat, however long it is held', () => {
    const stop = vi.fn();
    const chat = createChatPresentation({ chatManager: new ChatManager(), protocol: new GameProtocol(), sendPacket: () => {}, drafts: createDrafts() });
    const off = bindDesktopShortcuts(() => {}, () => {}, stop), bag = vi.fn(), slot = paneSlot(bag);
    slot.set(true);
    chat.openFull();
    for (const repeat of [false, true, true]) document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape',bubbles:true,cancelable:true,repeat}));
    expect([chat.mode, bag.mock.calls.length, stop.mock.calls.length]).toEqual(['glance', 0, 0]);
    slot.set(false);
    chat.destroy();
    off();
  });

  it('stops on a bare game screen', () => {
    const stop = vi.fn();
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    document.body.dispatchEvent(esc());
    expect(stop).toHaveBeenCalledTimes(1);
    off();
  });

  it('does not stop when the controller Back fallback synthesises Escape', () => {
    const stop = vi.fn();
    const off = bindDesktopShortcuts(() => {}, () => {}, stop);
    const scope = document.createElement('div');
    document.body.appendChild(scope);
    back(scope);
    expect(stop).not.toHaveBeenCalled();
    scope.remove();
    off();
  });
});

it('moves the menu rules and help with the action, and holds back a key outside the browser list', () => {
  const { keys } = characterHotkeys;
  const press = vi.fn(), off = bindDesktopShortcuts(vi.fn(), vi.fn(), undefined, { press });
  const menu = document.body.appendChild(document.createElement('div'));
  const down = (code: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { bubbles:true, cancelable:true, code, ...init });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  try {
    keys.assign('KeyR', '');
    keys.assign('KeyI', 'exura');
    keys.assign('Shift+KeyB', 'action:inventory');
    keys.assign('Backquote', 'action:map');
    keys.assign('KeyG', 'action:attack');
    menu.className = 'game-menu-pane open';
    down('KeyB', {shiftKey:true}); down('Backquote'); down('KeyG');
    expect(press).not.toHaveBeenCalled();
    down('KeyI');
    expect(press).toHaveBeenCalledWith('exura', false);
    menu.remove();
    expect(down('Backquote')).toBe(true);
    down('KeyB', {shiftKey:true}); down('KeyG');
    expect(press.mock.calls.slice(1)).toEqual([['action:map',false],['action:inventory',false],['action:attack',false]]);
    down('F10');
    const help = document.querySelector('.keyboard-controls')!.textContent;
    expect(help).toContain('Shift + B   Open and close your inventory');
    expect(help).not.toContain('Next set of hotkeys');
  } finally { menu.remove(); off(); keys.reset(); }
});

it('repeats a spell on a key or the current ring only at cooldown, until release, blur or a window', () => {
  vi.useFakeTimers();
  const { keys, words, repeat } = characterHotkeys;
  const press = vi.fn(), ring = vi.fn();
  const off = bindDesktopShortcuts(ring, vi.fn(), undefined, { press, set: () => 1, cooldown: () => 500 });
  const send = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable:true, ...init }));
  const before = words[6], again = repeat[6];
  const pane = document.createElement('div');
  try {
    keys.assign('Ctrl+KeyS', 'exura', true);
    keys.assign('Shift+Digit1', 'exori', true);
    send('KeyS', {ctrlKey:true});
    send('KeyS', {ctrlKey:true, repeat:true});
    send('Digit1');
    vi.advanceTimersByTime(499);
    expect(press.mock.calls).toEqual([['exura', false]]);
    expect(ring.mock.calls).toEqual([[0]]);
    vi.advanceTimersByTime(1);
    expect(press.mock.calls.slice(1)).toEqual([['exura', true],['exori', true]]);
    window.dispatchEvent(new KeyboardEvent('keyup', {code:'KeyS'}));
    vi.advanceTimersByTime(100);
    expect(press.mock.calls.slice(3)).toEqual([['exori', true]]);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(200);
    expect(press).toHaveBeenCalledTimes(4);
    send('F1');
    pane.dataset.padDialog = '';
    document.body.appendChild(pane);
    vi.advanceTimersByTime(100);
    pane.remove();
    vi.advanceTimersByTime(100);
    expect(press).toHaveBeenCalledTimes(4);
    send('F1');
    send('MetaLeft', {metaKey:true});
    vi.advanceTimersByTime(100);
    expect(press).toHaveBeenCalledTimes(4);
  } finally {
    off(); keys.reset(); pane.remove();
    words[6] = before; repeat[6] = again;
    vi.useRealTimers();
  }
});
