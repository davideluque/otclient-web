import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {moodAt, watchMood, crossfade} from '../lib/audio/music';
const town = [{x1:10,x2:20,y1:30,y2:40,z1:6,z2:8,name:'Test town',mood:'town' as const}];
it('includes the town boundary, respects floor bounds and gives dungeons precedence', () => {
  expect(moodAt({x:10,y:30,z:7},town)).toBe('town');
  expect(moodAt({x:20,y:40,z:6},town)).toBe('town');
  expect(moodAt({x:21,y:30,z:7},town)).toBe('wilderness');
  expect(moodAt({x:10,y:30,z:5},town)).toBe('wilderness');
  expect(moodAt({x:10,y:30,z:8},town)).toBe('dungeon');
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
it('requires three uninterrupted seconds and cancels an abandoned switch', () => {
  const change = vi.fn();
  const watcher = watchMood(change);
  watcher.update('town');vi.advanceTimersByTime(3000);
  watcher.update('dungeon');vi.advanceTimersByTime(2900);watcher.update('town');
  vi.advanceTimersByTime(3000);expect(change.mock.calls).toEqual([['town']]);
  watcher.update('dungeon');vi.advanceTimersByTime(2000);watcher.update('dungeon');
  vi.advanceTimersByTime(1000);expect(change.mock.calls).toEqual([['town'],['dungeon']]);
  watcher.destroy();
});
it('crossfades over two seconds and releases its timer', () => {
  const mix = vi.fn(), done = vi.fn();
  const cancel = crossfade(mix,done);
  expect(mix).toHaveBeenLastCalledWith(0);
  vi.advanceTimersByTime(1000);expect(mix).toHaveBeenLastCalledWith(0.5);
  vi.advanceTimersByTime(1000);expect(mix).toHaveBeenLastCalledWith(1);
  expect(done).toHaveBeenCalledOnce();cancel();expect(vi.getTimerCount()).toBe(0);
});
