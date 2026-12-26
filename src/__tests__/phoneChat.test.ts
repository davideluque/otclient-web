// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { ChatManager } from '../lib/chat/ChatManager';
import { createDrafts } from '../lib/chat/drafts';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { bindViewportCover, getPlayArea } from '../lib/jamera/viewport';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';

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
  const presentation = createChatPresentation({ chatManager: manager, drafts: createDrafts(), protocol: new GameProtocol(), sendPacket: () => {} });
  undo.push(() => presentation.destroy());
  return { presentation, manager };
}
function world() {
  const screen = { width: 0, height: 0 }, canvas = document.createElement('canvas');
  const scale = { x: 1, set: (v: number) => { scale.x = v; } };
  const app = { canvas, screen, stage: { scale }, renderer: { resize: (w: number, h: number) => { screen.width = w; screen.height = h; } } } as unknown as Application;
  undo.push(bindViewportCover(app));
  return { app, screen, scale };
}

beforeEach(() => {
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
  it('is open from the start, and one button that never moves hides it and shows it again', () => {
    const { presentation } = chat(), button = one('.chat-open-btn');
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
    presentation.setMode('glance');
    expect(screen.height).toBeGreaterThan(open);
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

  it('leaves the TV and a computer alone', () => {
    root.classList.add('tv-layout');
    const { screen } = world();
    expect(screen.height).toBe(844);
    expect(root.classList.contains('phone-upright')).toBe(false);
    expect(chat().presentation.mode).toBe('glance');
  });
});
