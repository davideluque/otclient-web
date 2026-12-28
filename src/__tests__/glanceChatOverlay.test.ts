// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SERVER_LOG_CHANNEL_ID, type ChatManager } from '../lib/chat/ChatManager';
import { chatStaysInView, createGlanceChatOverlay, GLANCE_IDLE_MS, keepChatInView } from '../lib/chat/GlanceChatOverlay';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); document.documentElement.className = ''; localStorage.clear(); });

it('goes idle a while after the last line and returns only with a new one', () => {
  const messages: object[] = [];
  const say = (text: string) => { messages.push({ id: messages.length, sender: 'Ann', text, timestamp: Date.now(), mode: 'say' }); };
  const chat = createGlanceChatOverlay({
    chatManager: { activeChannel: { id: 0, messages }, getChannel: () => undefined, unreadCount: 0 } as unknown as ChatManager, onOpenQuick: vi.fn(),
  });
  const idle = () => chat.el.classList.contains('idle');
  say('hello'); chat.render();
  vi.advanceTimersByTime(GLANCE_IDLE_MS - 1);
  expect(idle()).toBe(false);
  say('again'); chat.render();
  vi.advanceTimersByTime(GLANCE_IDLE_MS - 1);
  expect(idle()).toBe(false);
  vi.advanceTimersByTime(1);
  expect(idle()).toBe(true);
  chat.render(); // The same lines: an unread count changed.
  expect(idle()).toBe(true);
  say('new'); chat.render();
  expect(idle()).toBe(false);
  chat.destroy();
});

it('does not bring back lines that came while the full chat was open, or old ones of another channel', () => {
  const line = (text: string, age: number) => ({ senderName: 'Ann', text, timestamp: Date.now() - age, messageType: 'say' });
  const manager = { activeChannel: { id: 0, messages: [line('long ago', 60_000)] }, getChannel: () => undefined, unreadCount: 0 };
  const chat = createGlanceChatOverlay({ chatManager: manager as unknown as ChatManager, onOpenQuick: vi.fn() });
  const idle = () => chat.el.classList.contains('idle');
  chat.render();
  expect(idle()).toBe(true);
  manager.activeChannel = { id: 0, messages: [line('just now', GLANCE_IDLE_MS - 1000)] };
  chat.render();
  expect(idle()).toBe(false);
  vi.advanceTimersByTime(1000); // Only what is left of its time.
  expect(idle()).toBe(true);
  chat.destroy();
});

it('shows server news whatever tab is open, and leaves old speech where it was', () => {
  keepChatInView(false);
  const now = Date.now();
  const speech = (text: string, age: number) => ({ senderName: 'Ann', text, timestamp: now - age, messageType: 'say' });
  const server = (text: string, age: number) => ({ ...speech(text, age), senderName: '', system: true });
  const manager = {
    activeChannel: { id: 7, messages: [speech('minutes ago', 300_000), speech('just now', 2000)] },
    getChannel: (id: number) => id === SERVER_LOG_CHANNEL_ID ? { id, messages: [server('old news', 20_000), server('You see a door.', 1000)] } : { id, messages: [speech('said in Default', 500)] },
    unreadCount: 0,
  };
  const chat = createGlanceChatOverlay({ chatManager: manager as unknown as ChatManager, onOpenQuick: vi.fn() });
  chat.render();
  expect(chat.el.textContent).toContain('just now');
  expect(chat.el.firstElementChild!.textContent).toContain('You see a door.');
  expect(chat.el.childElementCount).toBe(2);
  chat.destroy();
});

it('keeps the latest lines on the big screen, old ones too, unless the setting is off (#808)', () => {
  keepChatInView(true);
  const line = (text: string, age: number, more = {}) => ({ senderName: 'Ann', text, timestamp: Date.now() - age, messageType: 'say', ...more });
  const messages = [line('first', 900_000), line('Welcome!', 600_000, { system: true }), ...['a', 'b', 'c', 'd'].map(text => line(text, 1000))];
  const chat = createGlanceChatOverlay({
    chatManager: { activeChannel: { id: 0, messages }, getChannel: () => undefined, unreadCount: 0 } as unknown as ChatManager, onOpenQuick: vi.fn(),
  });
  const lines = () => [...chat.el.querySelectorAll('.text')].map(el => el.textContent).reverse();
  chat.render();
  expect(lines()).toEqual(['Welcome!', 'a', 'b', 'c', 'd']);
  // A hit that is not for this place leaves the rows alone.
  const row = chat.el.firstElementChild;
  messages.push(line('You lose 5 hitpoints.', 0, { system: true, inPreview: false }));
  chat.render();
  expect(chat.el.firstElementChild).toBe(row);
  keepChatInView(false);
  chat.render();
  expect(lines()).toEqual(['b', 'c', 'd']);
  expect(localStorage.getItem('otclient.chat.fades')).toBe('on');
  chat.destroy();
});

it('until the player chooses, the lines stay on a big screen and go on a phone (#969)', () => {
  expect(chatStaysInView()).toBe(false);
  document.documentElement.classList.add('tv-layout');
  expect(chatStaysInView()).toBe(true);
  keepChatInView(false);
  expect(chatStaysInView()).toBe(false);
  document.documentElement.classList.remove('tv-layout');
  keepChatInView(true);
  expect(chatStaysInView()).toBe(true);
});
