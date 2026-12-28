// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { MARKER_TEXT_MAX, markerNear, openMarkers } from '../lib/map/markers';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });
const key = 'otclient.map.markers:me';

it('keeps one mark a tile and short words', () => {
  const store = openMarkers('me');
  expect(store.set({ x: 5, y: 6, z: 7, icon: 'star', text: 'x'.repeat(60) })).toBe(true);
  store.set({ x: 5, y: 6, z: 8, icon: 'bag', text: '' });
  store.set({ x: 5, y: 6, z: 7, icon: 'coin', text: 'bank' });
  expect(openMarkers('me').list).toEqual([{ x: 5, y: 6, z: 8, icon: 'bag', text: '' }, { x: 5, y: 6, z: 7, icon: 'coin', text: 'bank' }]);
  store.set({ x: 1, y: 1, z: 7, icon: 'star', text: 'x'.repeat(60) });
  expect(store.list[2].text).toHaveLength(MARKER_TEXT_MAX);
});

it('leaves out what it cannot read, and starts empty when all is broken', () => {
  localStorage.setItem(key, JSON.stringify([null, 3, { x: 1, y: 2, z: 99, icon: 'star', text: '' }, { x: 1, y: 2, z: 7, icon: 'cat', text: '' }, { x: 1, y: 2, z: 7, icon: 'star', text: 'ok' }]));
  expect(openMarkers('me').list).toEqual([{ x: 1, y: 2, z: 7, icon: 'star', text: 'ok' }]);
  localStorage.setItem(key, '{');
  expect(openMarkers('me').list).toEqual([]);
});

it('says when a mark cannot be kept, and still shows it', () => {
  const store = openMarkers('me');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  expect(store.set({ x: 1, y: 2, z: 7, icon: 'star', text: '' })).toBe(false);
  expect(store.list).toHaveLength(1);
});

it('finds the nearest mark on the same floor within reach', () => {
  const marks = [{ x: 10, y: 10, z: 7, icon: 'star', text: 'a' }, { x: 12, y: 10, z: 7, icon: 'star', text: 'b' }, { x: 11, y: 10, z: 6, icon: 'star', text: 'c' }] as const;
  expect(markerNear(marks, 11.8, 10.5, 7, 3)?.text).toBe('b');
  expect(markerNear(marks, 11.5, 10.5, 6, 3)?.text).toBe('c');
  expect(markerNear(marks, 20, 10.5, 7, 3)).toBeNull();
});
