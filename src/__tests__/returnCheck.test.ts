// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameClient } from '../lib/net/common/GameClient';
import { holdGame } from '../lib/jamera/heldGame';
import { checkLineOnReturn } from '../lib/jamera/returnCheck';

const checkLine = vi.fn<(waiting: (on: boolean) => void) => void>();
const woke = vi.fn();
let stop: () => void;
const show = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => { vi.useFakeTimers(); stop = checkLineOnReturn(() => ({ checkLine }) as unknown as GameClient, woke); });
afterEach(() => { stop(); checkLine.mockReset(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('asks once when the page is back in view, and shows a line only while it waits', () => {
  vi.advanceTimersByTime(60_000);
  expect(checkLine).not.toHaveBeenCalled();
  show(true);
  vi.setSystemTime(Date.now() + 300_000); // The page stood still.
  show(false);
  vi.advanceTimersByTime(10_000);
  expect(checkLine).toHaveBeenCalledOnce();
  const waiting = checkLine.mock.calls[0][0];
  waiting(true);
  expect(document.querySelector('.back-soon')?.textContent).toBe('Back in a moment…');
  waiting(false);
  expect(document.querySelector('.back-soon')).toBeNull();
});

it('notices that a laptop slept with the game in view', () => {
  vi.setSystemTime(Date.now() + 30_000);
  vi.advanceTimersByTime(2000);
  expect(checkLine).toHaveBeenCalledOnce();
  expect(woke).toHaveBeenCalledOnce();
});

it('keeps keys from the game that waits for its line, not from the login page or the browser', () => {
  const heard = vi.fn(), press = (target: Element, init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  document.body.innerHTML = '<input><button></button><div class="jamera-login"><button></button></div>';
  document.addEventListener('keydown', heard);
  const release = holdGame(), [input, game, login] = document.body.querySelectorAll('input,button');
  expect(press(game, { key: 'Enter' })).toBe(true);
  expect(press(input, { key: 'a' })).toBe(false); // Written on; only sending waits.
  expect(press(input, { key: 'Enter' })).toBe(true);
  expect(heard).not.toHaveBeenCalled();
  expect(press(login, { key: 'Enter' })).toBe(false);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(press(game, { key: 'r', ctrlKey: true })).toBe(false); // The browser reloads; the game hears nothing.
  expect(heard).toHaveBeenCalledTimes(1);
  release();
  expect(press(game, { key: 'Enter' })).toBe(false);
  document.removeEventListener('keydown', heard);
});
