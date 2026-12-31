// @vitest-environment happy-dom
import { desktopPlan } from '../lib/ui/desktopPlan';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { ChatManager } from '../lib/chat/ChatManager';
import { createDrafts } from '../lib/chat/drafts';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { bindViewportCover, getPlayArea, getVisibleTiles } from '../lib/jamera/viewport';
import { createKeyboard } from '../lib/keyboard';
import { takesKeys } from '../lib/typing';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { showBigScreen } from '../lib/tv/bigScreen';

const root = document.documentElement;
const one = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
let undo: (() => void)[] = [];
let upright = true;

function turn(to: 'upright' | 'sideways'): void {
  upright = to === 'upright';
  vi.stubGlobal('innerWidth', upright ? 390 : 844);
  vi.stubGlobal('innerHeight', upright ? 844 : 390);
  window.dispatchEvent(new Event('resize'));
}
function chat(manager = new ChatManager()) {
  const sendPacket = vi.fn();
  const presentation = createChatPresentation({ chatManager: manager, drafts: createDrafts(), protocol: new GameProtocol(), sendPacket });
  undo.push(() => presentation.destroy());
  return { presentation, manager, sendPacket };
}
function world() {
  const screen = { width: 0, height: 0 }, canvas = document.createElement('canvas');
  const scale = { x: 1, set: (v: number) => { scale.x = v; } };
  const app = { canvas, screen, stage: { scale }, renderer: { resize: (w: number, h: number) => { screen.width = w; screen.height = h; } } } as unknown as Application;
  undo.push(bindViewportCover(app));
  return { app, screen, scale };
}

beforeEach(() => {
  localStorage.setItem('otclient.chat.upright', 'open');
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('landscape') ? !upright : false, addEventListener() {}, removeEventListener() {} }));
  turn('upright');
});
afterEach(() => {
  undo.forEach(end => end());
  undo = [];
  vi.unstubAllGlobals();
  localStorage.clear();
  root.className = '';
  document.body.replaceChildren();
});

describe('the chat of an upright phone', () => {
  it('starts with its last lines, and one button that never moves shows and hides it', () => {
    localStorage.clear();
    const { presentation } = chat(), button = one('.chat-open-btn');
    expect(presentation.mode).toBe('glance');
    button.click();
    expect(presentation.mode).toBe('quick');
    expect(button.getAttribute('aria-label')).toBe('Close chat');
    button.click();
    expect(presentation.mode).toBe('glance');
    expect(button.style.display).toBe('');
    button.click();
    expect(presentation.mode).toBe('quick');
  });

  it('stays hidden the next time for a player who hid it', () => {
    const first = chat();
    one('.chat-open-btn').click();
    first.presentation.destroy(); undo = [];
    document.body.replaceChildren();
    expect(chat().presentation.mode).toBe('glance');
  });

  it('gives way to the whole game sideways, and is back upright', () => {
    const { presentation } = chat();
    turn('sideways');
    expect(presentation.mode).toBe('glance');
    turn('upright');
    expect(presentation.mode).toBe('quick');
  });

  it('fades only the edges with more channels and shows the chosen tab again on reopening sideways', () => {
    turn('sideways');
    const { presentation } = chat();
    presentation.openQuick();
    const tabs = one('.quick-chat-tabs');
    Object.defineProperties(tabs, { clientWidth: { value: 120 }, scrollWidth: { value: 300 } });
    Object.defineProperties(one('.quick-chat-tabs .active'), { offsetLeft: { value: 0 }, offsetWidth: { value: 80 } });
    const fades = () => ['more-left', 'more-right'].filter(name => tabs.classList.contains(name));
    tabs.scrollLeft = 60;
    tabs.dispatchEvent(new Event('scroll'));
    expect(fades()).toEqual(['more-left', 'more-right']);
    tabs.scrollLeft = 180;
    tabs.dispatchEvent(new Event('scroll'));
    expect(fades()).toEqual(['more-left']);
    presentation.setMode('glance');
    presentation.openQuick();
    expect(tabs.scrollLeft).toBe(0);
    expect(fades()).toEqual(['more-right']);
  });

  it('fades the extra rows of channels above or below the full chat', () => {
    const { presentation } = chat();
    presentation.openFull();
    const tabs = one('.full-chat-tabs');
    Object.defineProperties(tabs, { clientHeight: { value: 192 }, scrollHeight: { value: 288 } });
    tabs.dispatchEvent(new Event('scroll'));
    expect(tabs.classList.contains('more-below')).toBe(true);
    tabs.scrollTop = 96;
    tabs.dispatchEvent(new Event('scroll'));
    expect(tabs.classList.contains('more-above')).toBe(true);
    expect(tabs.classList.contains('more-below')).toBe(false);
  });

  it('loses nothing when the phone is turned while somebody writes', () => {
    const { presentation } = chat(), field = one<HTMLInputElement>('.quick-chat input');
    field.focus();
    field.value = 'half a sentence';
    field.dispatchEvent(new Event('input'));
    turn('sideways');
    expect(presentation.mode).toBe('quick');
    expect(field.value).toBe('half a sentence');
    expect(document.activeElement).toBe(field);
  });

  it('comes back after a controller only when the finger is up, so that the first tap meets the tile under it', async () => {
    const { presentation } = chat();
    const input = (pad: boolean) => { root.classList.toggle('pad-input', pad); document.dispatchEvent(new Event('pad-input-changed')); };
    const later = () => new Promise(done => setTimeout(done, 5));
    input(true);
    expect(presentation.mode).toBe('glance');
    window.addEventListener('pointerdown', () => input(false), { capture: true, once: true });
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await later();
    expect(presentation.mode).toBe('glance');
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(presentation.mode).toBe('glance'); // The game still has to see this tap.
    await later();
    expect(presentation.mode).toBe('quick');
    input(true);
    input(false); // A key, for example: there is no finger to wait for.
    await later();
    expect(presentation.mode).toBe('quick');
  });

  it('leaves the full chat as the phone is held then, and as it was if nothing changed', () => {
    const { presentation } = chat();
    presentation.openFull();
    presentation.fullView.close();
    expect(presentation.mode).toBe('quick');
    presentation.openFull();
    turn('sideways');
    presentation.fullView.close();
    expect(presentation.mode).toBe('glance');
    turn('upright');
    presentation.openFull();
    root.classList.add('pad-input');
    document.dispatchEvent(new Event('pad-input-changed'));
    presentation.fullView.close();
    expect(presentation.mode).toBe('glance');
  });

  it('comes back at the oldest line for somebody who reads there', () => {
    const { presentation, manager } = chat(), list = one('.quick-chat-messages');
    manager.handleMessage({ senderName: 'Eldrin', messageType: 'say', text: 'Hello', timestamp: 1 });
    Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 100 } });
    list.scrollTop = 0;
    one('.chat-open-btn').click();
    list.scrollTop = 400;
    presentation.setMode('quick');
    expect(list.scrollTop).toBeLessThan(5);
  });

  it('has its place too when the window of a computer is made as narrow as a phone', () => {
    showBigScreen('medium');
    turn('sideways');
    const { presentation } = chat();
    turn('upright'); // A browser tells the new size first,
    expect(presentation.mode).toBe('quick');
    expect(one('.quick-chat').classList.contains('strip')).toBe(true);
    showBigScreen(null); // and then that there is no room any more for the view of a computer.
    expect(presentation.mode).toBe('quick');
    turn('sideways');
    showBigScreen('medium');
    expect(presentation.mode).toBe('glance');
  });

  it('is a window on a TV whose screen stands upright', () => {
    root.className = 'tv-layout';
    const { presentation } = chat();
    presentation.openQuick();
    expect(one('.quick-chat').classList.contains('landscape')).toBe(true);
    expect(one('.quick-chat').getAttribute('role')).toBe('dialog');
  });

  it('is no window that takes the keys of the game', () => {
    chat();
    expect(one('.quick-chat').getAttribute('role')).toBe('region');
  });

  it('adds new lines without touching those that stand there', () => {
    const { manager } = chat(), say = (text: string) => manager.handleMessage({ senderName: 'Eldrin', messageType: 'say', text, timestamp: 1 });
    say('one');
    const row = one('.quick-chat .msg');
    say('two');
    expect(one('.quick-chat .msg')).toBe(row);
    expect([...document.querySelectorAll('.quick-chat .msg .text')].map(el => el.textContent)).toEqual(['one', 'two']);
    for (let i = 0; i < 700; i++) say('line ' + i);
    expect([...document.querySelectorAll('.quick-chat .msg .text')].map(el => el.textContent)).toEqual(manager.activeChannel!.messages.map(m => m.text));
  });
});

describe('the world of an upright phone', () => {
  it('ends above the chat, with the player in the middle of it', () => {
    const { app, screen } = world();
    const { presentation } = chat();
    const open = screen.height;
    expect(open).toBeLessThan(400);
    expect(root.style.getPropertyValue('--world-bottom')).toBe(open + 'px');
    const area = getPlayArea(app);
    expect(area.y + area.height / 2).toBeCloseTo(open / 2);
    const extent = getVisibleTiles(app)!;
    expect(extent.bottom).toBeCloseTo(open / 2 / (app.stage.scale.x * 32));
    const playerY = () => parseFloat(root.style.getPropertyValue('--player-y'));
    expect(playerY()).toBeCloseTo(open / 2);
    expect(parseFloat(root.style.getPropertyValue('--world-tile'))).toBeCloseTo(app.stage.scale.x * 32);
    presentation.setMode('glance');
    expect(screen.height).toBeGreaterThan(open);
    expect(getVisibleTiles(app)!.bottom).toBeGreaterThan(extent.bottom);
    const closed = getPlayArea(app);
    expect(playerY()).toBeCloseTo(closed.y + closed.height / 2);
    expect(playerY()).toBeLessThan(screen.height / 2); // The camera is limited by the rows above the player.
    expect(root.classList.contains('phone-strip')).toBe(true);
  });

  it('keeps the size of a tile, and gives the controls their place to the keyboard', () => {
    const { scale, screen } = world(), before = scale.x;
    chat();
    expect(scale.x).toBe(before);
    vi.stubGlobal('visualViewport', { width: 390, height: 500, offsetLeft: 0, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {} });
    window.dispatchEvent(new Event('jamera:phone-chat'));
    expect(scale.x).toBe(before);
    expect(root.classList.contains('phone-typing')).toBe(true);
    expect(root.style.getPropertyValue('--chat-bottom')).toBe('500px');
    expect(screen.height).toBe(300);
  });

  it('knows the keyboard also in a browser that makes the whole page lower for it', () => {
    chat();
    const { screen, scale } = world(), tile = scale.x;
    one<HTMLInputElement>('.quick-chat input').focus();
    vi.stubGlobal('innerHeight', 500);
    window.dispatchEvent(new Event('jamera:phone-chat')); // Measures at once.
    expect(root.classList.contains('phone-typing')).toBe(true);
    expect(scale.x).toBe(tile);
    expect(screen.height).toBeGreaterThan(290);
  });

  it.each(['Send message', 'Default'])('%s keeps the keyboard of a phone open, and after a mouse the arrow keys walk again', name => {
    chat();
    const button = [...document.querySelectorAll<HTMLElement>('.quick-chat button')].find(el => (el.getAttribute('aria-label') ?? el.textContent) === name)!;
    const staysInField = (pointerType: string) => {
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
      return !button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    };
    expect(['mouse', 'touch', 'mouse'].map(staysInField)).toEqual([false, true, false]);
  });

  it('leaves the TV alone', () => {
    root.classList.add('tv-layout');
    const { screen } = world();
    expect(screen.height).toBe(844);
    expect(root.classList.contains('phone-upright')).toBe(false);
    expect(chat().presentation.mode).toBe('glance');
  });
});

describe('the chat on a computer', () => {
  beforeEach(() => {
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('innerHeight', 1080);
    showBigScreen('medium');
  });

  function controls() {
    const { presentation, manager, sendPacket } = chat(), hotkey = vi.fn(), stop = vi.fn();
    const keyboard = createKeyboard({ blocked: takesKeys });
    undo.push(keyboard.destroy, bindDesktopShortcuts(hotkey, () => presentation.openQuick(true), stop));
    const field = one<HTMLInputElement>('.quick-chat input'), sign = one('.strip-mode');
    const press = (code: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const write = (text: string) => { field.value = text; field.dispatchEvent(new Event('input')); };
    return { manager, sendPacket, keyboard, hotkey, stop, field, sign, press, write };
  }

  it('lets go of a walk on Enter, writes letters and numbers and plays again after sending', () => {
    const { keyboard, hotkey, field, sign, press, write, sendPacket } = controls();
    expect(sign.textContent).toBe('Hotkeys on · Enter to chat');
    press('Digit1');
    press('KeyW');
    expect(keyboard.heldDirection).not.toBeNull();
    press('Enter');
    expect(document.activeElement).toBe(field);
    expect(sign.textContent).toBe('Chat on · Esc for hotkeys');
    expect(keyboard.heldDirection).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    expect(keyboard.takeTaps()).toEqual([]);
    expect(press('KeyW')).toBe(false);
    expect(press('Digit1')).toBe(false);
    expect(hotkey).toHaveBeenCalledOnce();
    expect(keyboard.heldDirection).toBeNull();
    write('wasd 123456');
    press('Enter');
    expect(sendPacket).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(field);
    expect(sign.textContent).toBe('Hotkeys on · Enter to chat');
    press('KeyW');
    expect(keyboard.heldDirection).not.toBeNull();
    press('Enter');
    press('Enter');
    expect(document.activeElement).not.toBe(field);
    expect(sendPacket).toHaveBeenCalledOnce();
    press('KeyW', { repeat: true });
    expect(keyboard.heldDirection).toBeNull();
  });

  it('casts once per function key in the strip, never while composing or in another field or window', () => {
    const { hotkey, field, press } = controls();
    press('F6');
    field.focus();
    for (let i = 1; i <= 6; i++) {
      expect(press('F' + i)).toBe(true);
      expect(press('F' + i, { repeat: true })).toBe(true);
    }
    expect(press('F1', { isComposing: true })).toBe(false);
    expect(press('F1', { ctrlKey: true })).toBe(false);
    expect(press('F7')).toBe(false);
    const pane = document.body.appendChild(document.createElement('div'));
    pane.className = 'settings-pane open';
    expect(press('F1')).toBe(false);
    pane.remove();
    document.body.appendChild(document.createElement('input')).focus();
    expect(press('F1')).toBe(false);
    expect(hotkey.mock.calls.flat()).toEqual([5, 0, 1, 2, 3, 4, 5]);
  });

  it('leaves the old field and keys to a controller', () => {
    const { field, press, hotkey } = controls();
    root.classList.add('pad-input');
    document.dispatchEvent(new Event('pad-input-changed'));
    expect(document.querySelector('.strip-mode')).toBeNull();
    expect(field.placeholder).toBe('Type a message…');
    expect(press('Enter', { shiftKey: true })).toBe(false);
    press('Enter');
    expect(document.activeElement).toBe(field);
    expect(press('F1')).toBe(false);
    expect(hotkey).not.toHaveBeenCalled();
  });

  it.each(['Escape', 'Shift + Enter', 'sign', 'game'])('%s keeps the draft and ends repeated sending', exit => {
    const { field, sign, press, write, stop, sendPacket } = controls();
    if (exit === 'sign') sign.click(); else press('Enter', { shiftKey: true });
    for (const line of ['first', 'second']) {
      expect(document.activeElement).toBe(field);
      write(line);
      press('Enter');
    }
    expect(document.activeElement).toBe(field);
    write('later');
    if (exit === 'sign') sign.click();
    else if (exit === 'game') document.body.appendChild(document.createElement('canvas')).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    else if (exit === 'Escape') press('Escape');
    else press('Enter', { shiftKey: true });
    expect(document.activeElement).not.toBe(field);
    expect(document.activeElement).not.toBe(sign);
    expect(stop).not.toHaveBeenCalled();
    expect(sendPacket).toHaveBeenCalledTimes(2);
    press('Escape');
    expect(stop).toHaveBeenCalledOnce();
    press('Enter');
    expect(field.value).toBe('later');
    press('Enter');
    expect(sendPacket).toHaveBeenCalledTimes(3);
    expect(document.activeElement).not.toBe(field);
  });

  it('keeps the mode on a click on a tab, and nothing but the field stands beside the sign', () => {
    const { manager, field, sign, write } = controls();
    expect(field.placeholder).toBe('');
    expect(sign.nextElementSibling).toBe(one('.quick-chat-input-row'));
    manager.openPrivateChannel('Player');
    const tab = (which: string) => {
      const button = one(`.quick-chat-tabs button:${which}-child`);
      if (button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) button.focus();
      button.click();
    };
    tab('last');
    expect(document.activeElement).not.toBe(field); // Who only looks at a tab still walks with W.
    expect(sign.textContent).toBe('Hotkeys on · Enter to chat');
    sign.click();
    tab('first'); tab('last');
    expect(document.activeElement).toBe(field);
    write('hello');
    sign.click();
    expect(document.activeElement).not.toBe(field);
  });

  it('keeps the canvas and the player above the strip and returns the whole window to a controller', () => {
    const { app, screen } = world();
    const { presentation } = chat();
    expect(presentation.mode).toBe('quick');
    expect(one('.quick-chat').getAttribute('role')).toBe('region');
    expect(one('.chat-open-btn').style.display).toBe('none');
    const { world: place, tile } = desktopPlan(1920, 1080, 1, {});
    expect(screen).toEqual({ width: place.width, height: place.height });
    expect([app.canvas.style.left, app.canvas.style.top]).toEqual([place.x + 'px', place.y + 'px']);
    expect(getVisibleTiles(app)).toMatchObject({ left: place.width / tile / 2, right: place.width / tile / 2 });
    expect(getPlayArea(app).height).toBeLessThan(1080);
    expect(parseFloat(root.style.getPropertyValue('--player-y'))).toBe(place.y + screen.height / 2);
    const before = screen.height;
    presentation.openFull();
    expect(screen.height).toBe(before);
    presentation.fullView.close();
    expect(presentation.mode).toBe('quick');
    root.classList.add('pad-input');
    document.dispatchEvent(new Event('pad-input-changed'));
    expect(presentation.mode).toBe('glance');
    expect(screen).toEqual({ width: 1920, height: 1080 });
    root.classList.remove('pad-input');
    document.dispatchEvent(new Event('pad-input-changed'));
    expect(screen.height).toBe(before);
  });

  it('shows the latest message and keeps a draft across temporary opening and Escape', () => {
    const { presentation, manager } = chat();
    one('.quick-chat-close').click();
    manager.handleMessage({ senderName: 'Player', messageType: 'say', text: 'Hello', timestamp: 1 });
    expect(one('.strip-last').textContent).toContain('Hello');
    expect(one('.strip-unread').textContent).toBe('1 new');
    presentation.openQuick(true);
    const field = one<HTMLInputElement>('.quick-chat input');
    field.value = 'a draft';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(presentation.mode).toBe('glance');
    presentation.openQuick(true);
    expect(field.value).toBe('a draft');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(presentation.mode).toBe('glance');
    expect(JSON.parse(localStorage.getItem('otclient.chat.strip')!).folded).toBe(true);
  });

  it('only folds automatically while the window is short, unless opened there by hand', () => {
    const { presentation } = chat();
    const resize = (height: number) => {
      vi.stubGlobal('innerHeight', height);
      window.dispatchEvent(new Event('resize'));
      return presentation.mode;
    };
    expect(resize(629)).toBe('glance');
    expect(resize(630)).toBe('quick');
    expect(resize(610)).toBe('glance');
    one('.quick-chat-close').click();
    expect(resize(600)).toBe('quick');
  });
});
