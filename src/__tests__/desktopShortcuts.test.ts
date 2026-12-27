// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { createDrafts } from '../lib/chat/drafts';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { createVipList } from '../lib/vipList';
import { back } from '../lib/gamepad/focus';
import { bindDesktopShortcuts, shortcutFor } from '../lib/jamera/desktopShortcuts';

describe('desktop shortcuts', () => {
  it('uses physical codes and keeps modified keys, repeats and text editing available', () => {
    expect(['F1','F2','F6','F7','Enter','F10','KeyX'].map(code => shortcutFor(code,false,false,false)))
      .toEqual([0,1,5,null,'chat','help',null]);
    expect(shortcutFor('F1',true,false,false)).toBeNull();
    expect(['Digit1','Digit2','Digit6','Digit7','Digit0','Numpad1'].map(code => shortcutFor(code,false,false,false)))
      .toEqual([0,1,5,null,null,null]);
    expect(['Digit1','Digit6','Digit7','F1','KeyQ','Enter'].map(code => shortcutFor(code,false,false,false,true)))
      .toEqual([6,11,null,null,null,null]);
    expect([shortcutFor('KeyQ',false,false,false), shortcutFor('KeyQ',false,true,false), shortcutFor('KeyQ',false,false,true)]).toEqual(['set',null,null]);
    expect(shortcutFor('Digit1',true,false,false,true)).toBeNull();
    expect(shortcutFor('Digit1',true,false,false)).toBeNull(); // Ctrl or Cmd + 1 is the browser's.
    expect(shortcutFor('Enter',false,true,false)).toBeNull();
    expect(shortcutFor('F10',false,false,true)).toBeNull();
  });

  it('maps a bare Escape to stop and leaves modified or repeating Escape alone', () => {
    expect(shortcutFor('Escape',false,false,false)).toBe('stop');
    expect(shortcutFor('Escape',true,false,false)).toBeNull();
    expect(shortcutFor('Escape',false,true,false)).toBeNull();
    expect(shortcutFor('Escape',false,false,true)).toBeNull();
  });
});

it('E, I and M attack the next monster and open the inventory and the map, but not while somebody types', () => {
  const more = { target: vi.fn(), inventory: vi.fn(), map: vi.fn() };
  const off = bindDesktopShortcuts(() => {}, () => {}, undefined, undefined, more);
  const field = document.body.appendChild(document.createElement('input'));
  const press = (el: HTMLElement, code: string, init: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init }));
  const calls = () => [more.target, more.inventory, more.map].map(one => one.mock.calls.length);
  for (const code of ['KeyE', 'KeyI', 'KeyM']) { press(field, code); press(document.body, code, { ctrlKey: true }); press(document.body, code, { repeat: true }); }
  expect(calls()).toEqual([0, 0, 0]);
  for (const code of ['KeyE', 'KeyI', 'KeyM']) press(document.body, code);
  expect(calls()).toEqual([1, 1, 1]);
  // The menu opened with the mouse: the focus is still on the game.
  const menu = document.body.appendChild(document.createElement('div'));
  menu.className = 'game-menu-pane open';
  menu.getClientRects = () => [{}] as unknown as DOMRectList;
  for (const code of ['KeyE', 'KeyI', 'KeyM']) press(document.body, code);
  expect(calls()).toEqual([1, 1, 1]);
  menu.remove();
  field.remove();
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
