// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatManager } from '../lib/chat/ChatManager';
import { createGlanceChatOverlay, GLANCE_IDLE_MS } from '../lib/chat/GlanceChatOverlay';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

it('goes idle a while after the last line and returns only with a new one', () => {
  const messages: object[] = [];
  const say = (text: string) => { messages.push({ id: messages.length, sender: 'Ann', text, timestamp: Date.now(), mode: 'say' }); };
  const chat = createGlanceChatOverlay({
    chatManager: { activeChannel: { messages }, unreadCount: 0 } as unknown as ChatManager, onOpenQuick: vi.fn(),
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
  const manager = { activeChannel: { messages: [line('long ago', 60_000)] }, unreadCount: 0 };
  const chat = createGlanceChatOverlay({ chatManager: manager as unknown as ChatManager, onOpenQuick: vi.fn() });
  const idle = () => chat.el.classList.contains('idle');
  chat.render();
  expect(idle()).toBe(true);
  manager.activeChannel = { messages: [line('just now', GLANCE_IDLE_MS - 1000)] };
  chat.render();
  expect(idle()).toBe(false);
  vi.advanceTimersByTime(1000); // Only what is left of its time.
  expect(idle()).toBe(true);
  chat.destroy();
});
