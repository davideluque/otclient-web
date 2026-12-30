// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { browserKey, keepBrowserOut } from '../lib/jamera/gameKeys';

const none = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
const ctrl = { ...none, ctrlKey: true }, cmd = { ...none, metaKey: true }, alt = { ...none, altKey: true };
/** Which of these does the game hold? */
const heldOf = (codes: string[], keys = none, writing = false, mac = false) => codes.filter(code => browserKey({ code, ...keys }, writing, mac));

describe('the keys of the browser', () => {
  it('holds F1 to F10, also with Ctrl and in a text field, and leaves F11, F12 and Alt + F4', () => {
    const keys = ['F1', 'F3', 'F5', 'F7', 'F10', 'F11', 'F12'];
    expect(heldOf(keys)).toEqual(['F1', 'F3', 'F5', 'F7', 'F10']);
    expect(heldOf(['F5'], ctrl, true)).toEqual(['F5']);
    expect(heldOf(['F4', 'F5'], alt)).toEqual([]);
  });
  it('holds Ctrl or Cmd with arrows, numbers and letters, but not copying, zooming, quitting and the address', () => {
    const keys = ['ArrowLeft', 'Digit1', 'Digit9', 'KeyR', 'KeyS', 'KeyW', 'KeyT', 'KeyC', 'KeyV', 'KeyQ', 'KeyL', 'Digit0', 'Minus', 'Equal'];
    const holds = ['ArrowLeft', 'Digit1', 'Digit9', 'KeyR', 'KeyS', 'KeyW', 'KeyT'];
    expect(heldOf(keys, ctrl)).toEqual(holds);
    expect(heldOf(keys, cmd, false, true)).toEqual(holds);
    expect(heldOf(['KeyH', 'KeyM'], cmd, false, true)).toEqual([]); // The Mac hides and shrinks a window with them.
  });
  it('leaves the ways out: with Shift the page loads again, and Ctrl + Cmd + F is full screen', () => {
    expect(heldOf(['KeyR', 'KeyI'], { ...ctrl, shiftKey: true })).toEqual([]);
    expect(heldOf(['KeyF'], { ...ctrl, metaKey: true }, false, true)).toEqual([]);
  });
  it('lets a player write: moving by words, marking all, signs with AltGr, and Ctrl on a Mac', () => {
    expect(heldOf(['KeyA', 'KeyC', 'ArrowLeft', 'Backspace'], ctrl, true)).toEqual([]);
    expect(heldOf(['KeyR', 'KeyS', 'Digit2'], ctrl, true)).toEqual(['KeyR', 'KeyS', 'Digit2']);
    expect(heldOf(['KeyD', 'KeyF', 'KeyP'], ctrl, true, true)).toEqual([]);
    expect(heldOf(['KeyE', 'KeyQ', 'Digit2'], { ...ctrl, altKey: true }, true)).toEqual([]);
    expect(heldOf(['KeyE', 'Slash', 'Quote', 'Space'], none, true)).toEqual([]);
  });
  it('holds Alt with an arrow, which goes back a page, but on a Mac it moves by words while writing', () => {
    expect(heldOf(['ArrowLeft', 'Digit3', 'KeyF'], alt)).toEqual(['ArrowLeft', 'Digit3', 'KeyF']);
    expect(heldOf(['ArrowLeft', 'KeyF'], alt, true)).toEqual(['ArrowLeft']);
    expect(heldOf(['ArrowLeft'], alt, true, true)).toEqual([]);
  });
});

describe('in the game', () => {
  let ends: (() => void)[] = [];
  afterEach(() => { for (const end of ends) end(); ends = []; document.body.replaceChildren(); });
  const press = (code: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key: code, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('F5 is still the fifth hotkey, and never loads the page again, not even behind a window that keeps its keys', () => {
    const hotkey = vi.fn();
    ends = [keepBrowserOut(() => true), bindDesktopShortcuts(hotkey, vi.fn())];
    expect(press('F5')).toBe(true);
    expect(hotkey.mock.calls).toEqual([[4]]);
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    dialog.addEventListener('keydown', event => event.stopPropagation());
    expect(press('F5', {}, dialog)).toBe(true);
    expect(press('F5', { ctrlKey: true })).toBe(true);
    expect(hotkey).toHaveBeenCalledTimes(1);
  });
  it('says below the keys what a tab keeps, and nothing of it in full screen', () => {
    ends = [bindDesktopShortcuts(vi.fn(), vi.fn()), () => document.documentElement.classList.remove('computer')];
    document.documentElement.classList.add('computer');
    const help = () => document.querySelector('.keyboard-controls')?.textContent ?? '';
    press('F10');
    expect(help()).toContain('closes the browser tab');
    press('F10');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: document.body });
    press('F10');
    expect(help()).toContain('Show controls');
    expect(help()).not.toContain('closes the browser tab');
    Reflect.deleteProperty(document, 'fullscreenElement');
  });
  it('leaves everything alone on the login page', () => {
    ends = [keepBrowserOut(() => false)];
    expect(press('F5')).toBe(false);
    expect(press('KeyR', { ctrlKey: true })).toBe(false);
  });
  it('asks before the page is left, but only with a character in the game', () => {
    let playing = false;
    ends = [keepBrowserOut(() => playing)];
    const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(leave()).toBe(false);
    playing = true;
    expect(leave()).toBe(true);
  });
});
