import { afterEach, expect, it, vi } from 'vitest';
import { LoopWatch } from './loopWatch';

afterEach(() => { vi.useRealTimers(); });

it('remembers the longest wait for one to two seconds, and stops with its last user', () => {
  vi.useFakeTimers();
  const watch = new LoopWatch();
  watch.start();
  watch.start();
  vi.advanceTimersByTime(200);
  expect(watch.worst).toBe(0);
  vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 20 + 50);
  vi.advanceTimersByTime(20);
  expect(watch.worst).toBe(50);
  vi.restoreAllMocks();
  vi.advanceTimersByTime(1000);
  expect(watch.worst).toBe(50);
  vi.advanceTimersByTime(1000);
  expect(watch.worst).toBe(0);
  watch.stop();
  expect(vi.getTimerCount()).toBe(1);
  watch.stop();
  expect(vi.getTimerCount()).toBe(0);
});
