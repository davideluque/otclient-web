import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {moodAt, watchMood, fade, type Zone} from '../lib/audio/music';
import manifest from '../../public/audio/music.json';
import jameraZones from '../../public/audio/jamera-zones.json';
const town = [{x1:10,x2:20,y1:30,y2:40,z1:6,z2:8,name:'Test town',mood:'town' as const}];
it('includes the town boundary, respects floor bounds and falls back to dungeon below ground', () => {
  expect(moodAt({x:10,y:30,z:7},town)).toBe('town');
  expect(moodAt({x:20,y:40,z:6},town)).toBe('town');
  expect(moodAt({x:21,y:30,z:7},town)).toBe('wilderness');
  expect(moodAt({x:10,y:30,z:5},town)).toBe('wilderness');
  expect(moodAt({x:10,y:30,z:8},town)).toBe('town');
  expect(moodAt({x:10,y:30,z:9},town)).toBe('dungeon');
  expect(moodAt({x:21,y:30,z:8},town)).toBe('dungeon');
  expect(moodAt(null,town)).toBe('login');
});
// Temple positions from the Jamera map. Players log in and respawn there.
it.each([
  ["Ab'dendriel",32732,31634,7],['Kazordoon',32649,31925,11],['Thais',32369,32241,7],['Venore',32957,32076,7],
  ['Carlin',32360,31782,7],['Ankrahmun',33195,32853,8],['Darashia',33213,32454,1],['Port Hope',32595,32745,7],
  ['Edron',33217,31814,8],['Rookgaard',32097,32219,7],
] as const)('plays town music at the %s temple', (_name,x,y,z) => {
  expect(moodAt({x,y,z},jameraZones as Zone[])).toBe('town');
});
it('finds the Jamera zones under the world name its server sends (config.lua WorldName)', () => {
  expect(manifest.worlds['tibia world']).toBe('jamera-zones.json');
});
it('keeps the sewers under Thais and the depths below Kazordoon as dungeons', () => {
  expect(moodAt({x:32369,y:32241,z:8},jameraZones as Zone[])).toBe('dungeon');
  expect(moodAt({x:32649,y:31925,z:13},jameraZones as Zone[])).toBe('dungeon');
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
it('starts after three seconds, then lets music play before another area changes it', () => {
  const change = vi.fn();
  const watcher = watchMood(change);
  watcher.update('town');vi.advanceTimersByTime(3000);
  watcher.update('dungeon');vi.advanceTimersByTime(20000);expect(change.mock.calls).toEqual([['town']]);
  vi.advanceTimersByTime(5000);expect(change.mock.calls).toEqual([['town'],['dungeon']]);
  vi.advanceTimersByTime(60000);
  // Six uninterrupted seconds from then on: walking back cancels the switch.
  watcher.update('town');vi.advanceTimersByTime(5900);watcher.update('dungeon');
  vi.advanceTimersByTime(10000);expect(change).toHaveBeenCalledTimes(2);
  watcher.update('town');vi.advanceTimersByTime(3000);watcher.update('town');
  vi.advanceTimersByTime(3000);expect(change).toHaveBeenCalledTimes(3);
  watcher.destroy();
});
it('fades over two seconds and releases its timer', () => {
  const mix = vi.fn(), done = vi.fn();
  const cancel = fade(mix,done);
  expect(mix).toHaveBeenLastCalledWith(0);
  vi.advanceTimersByTime(1000);expect(mix).toHaveBeenLastCalledWith(0.5);
  vi.advanceTimersByTime(1000);expect(mix).toHaveBeenLastCalledWith(1);
  expect(done).toHaveBeenCalledOnce();cancel();expect(vi.getTimerCount()).toBe(0);
});
