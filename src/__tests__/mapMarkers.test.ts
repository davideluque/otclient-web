// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keptMarkers, MARKER_TEXT_MAX, markerNear, openMarkers } from '../lib/map/markers';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });
const key = 'jamera.map.markers:me';
const readAll = () => Object.assign({}, ...keptMarkers('me').map(part => part.read())) as Record<string, string>;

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

describe('on the server (#965)', () => {
  const marks = Array.from({ length: 120 }, (_, i) => ({ x: 32000 + i, y: 32000 + i * 3, z: i % 16, icon: 'star' as const, text: 'Höhle ' + i }));
  const sorted = (list: readonly { x: number }[]) => [...list].sort((a, b) => a.x - b.x);

  it('brings the marks to another device, in four short ASCII texts', () => {
    localStorage.setItem(key, JSON.stringify(marks));
    const texts = readAll();
    expect(Object.keys(texts)).toEqual(['markers1', 'markers2', 'markers3', 'markers4']);
    for (const text of Object.values(texts)) { expect(text).toMatch(/^[ -~]+$/); expect(text.length).toBeLessThan(3500); }
    localStorage.clear();
    const open = openMarkers('me');
    for (const part of keptMarkers('me')) part.write(texts);
    expect(sorted(open.list)).toEqual(marks);
    expect(readAll()).toEqual(texts);
    // The map was open all the time: a new mark joins the ones that came.
    open.set({ x: 1, y: 1, z: 7, icon: 'flag', text: '' });
    expect(openMarkers('me').list).toHaveLength(121);
  });

  it('changes one part for one mark, and says nothing without marks', () => {
    expect(new Set(Object.values(readAll()))).toEqual(new Set(['']));
    localStorage.setItem(key, JSON.stringify(marks));
    const before = readAll();
    openMarkers('me').remove(marks[0]);
    const after = readAll();
    expect(Object.keys(after).filter(name => after[name] !== before[name])).toHaveLength(1);
  });

  it('leaves the other three parts alone when one is newer', () => {
    localStorage.setItem(key, JSON.stringify(marks));
    const before = readAll();
    keptMarkers('me')[2].write({ markers3: '[[1,1,0,"star","new"]]' });
    expect(readAll()).toEqual({ ...before, markers3: '[[1,1,0,"star","new"]]' });
    keptMarkers('me')[2].write({ markers3: '' });
    expect(readAll()).toEqual({ ...before, markers3: '' });
  });

  it('keeps the marks of a part that cannot be read', () => {
    localStorage.setItem(key, JSON.stringify(marks));
    for (const bad of ['{', '{}', '[null]', '7']) keptMarkers('me')[1].write({ markers2: bad });
    expect(sorted(openMarkers('me').list)).toEqual(marks);
  });
});
