// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadPlacePicture, recallPlacePicture, rememberPlacePicture } from '../lib/webAssets/placePictures';

const need = (...textures: number[]) => ({ set: 'a', textures, images: [7] });
const ada = { server: 'game.example/ws', world: 'Ardora', name: 'Ada' };
const bob = { ...ada, name: 'Bob' };

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

it('remembers what each character last saw, and keeps the newest when a place is saved twice', () => {
  rememberPlacePicture(ada, need(1, 2));
  rememberPlacePicture(bob, need(5));
  rememberPlacePicture(ada, need(3));
  expect(recallPlacePicture(ada)).toEqual(need(3));
  expect(recallPlacePicture(bob)).toEqual(need(5));
});

it('offers the last place of the same world to a character that was never played here', () => {
  rememberPlacePicture(ada, need(1));
  rememberPlacePicture(bob, need(5));
  expect(recallPlacePicture({ ...ada, name: 'Cid' })).toEqual(need(5));
  expect(recallPlacePicture({ ...ada, name: 'Cid', world: 'Other' })).toBeNull();
  expect(recallPlacePicture({ ...ada, name: 'Cid', server: 'elsewhere' })).toBeNull();
});

it('keeps only a few characters, the ones played last', () => {
  for (let i = 0; i < 12; i++) rememberPlacePicture({ ...ada, name: 'N' + i }, need(i));
  expect(recallPlacePicture({ ...ada, name: 'N11' })).toEqual(need(11));
  expect(JSON.parse(localStorage.getItem('otclient.placePictures')!)).toHaveLength(8);
  // The first ones are gone: such a character gets the newest place of the world instead.
  expect(recallPlacePicture({ ...ada, name: 'N0' })).toEqual(need(11));
});

it('does not save an empty picture, and survives storage that is broken or full of something else', () => {
  rememberPlacePicture(ada, { set: 'a', textures: [], images: [] });
  expect(recallPlacePicture(ada)).toBeNull();
  localStorage.setItem('otclient.placePictures', '{"not":"a list"}');
  expect(recallPlacePicture(ada)).toBeNull();
  localStorage.setItem('otclient.placePictures', JSON.stringify([{ ...ada, need: { set: 'a', textures: ['x', 2.5, -1, 4], images: 'no' } }, 5, null]));
  expect(recallPlacePicture(ada)).toEqual({ set: 'a', textures: [4], images: [] });
  rememberPlacePicture(bob, need(9));
  expect(recallPlacePicture(bob)).toEqual(need(9));
});

it('reports the loading of a remembered picture and ends when it is complete', async () => {
  vi.useFakeTimers();
  let ready = 0;
  const stream = { preload: vi.fn(() => ({ ready, needed: 3 })) };
  const said: string[] = [];
  const done = loadPlacePicture(stream, need(1, 2), text => said.push(text));
  for (ready = 1; ready <= 3; ready++) await vi.advanceTimersByTimeAsync(50);
  await expect(done).resolves.toBe(true);
  expect(said).toEqual(['Loading pictures… 0 of 3', 'Loading pictures… 1 of 3', 'Loading pictures… 2 of 3']);
  expect(stream.preload).toHaveBeenCalledWith(need(1, 2));
});

it('says nothing when everything is there, and lets the player in when the loading stands still', async () => {
  vi.useFakeTimers();
  const said: string[] = [];
  await expect(loadPlacePicture({ preload: () => ({ ready: 0, needed: 0 }) }, need(1), text => said.push(text))).resolves.toBe(true);
  expect(said).toEqual([]);
  const stuck = loadPlacePicture({ preload: () => ({ ready: 1, needed: 3 }) }, need(1), text => said.push(text));
  await vi.advanceTimersByTimeAsync(7900);
  let over = false;
  void stuck.then(() => { over = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(over).toBe(false);
  await vi.advanceTimersByTimeAsync(300);
  await expect(stuck).resolves.toBe(false);
  expect(said).toEqual(['Loading pictures… 1 of 3']);
});

it('always ends: pictures that come and go are no progress, and an abandoned entry stops asking', async () => {
  vi.useFakeTimers();
  // Memory is full: what loads pushes something else out, for ever.
  let calls = 0;
  const comeAndGo = loadPlacePicture({ preload: () => ({ ready: calls++ % 2 ? 2 : 1, needed: 3 }) }, need(1), () => {});
  await vi.advanceTimersByTimeAsync(8200);
  await expect(comeAndGo).resolves.toBe(false);

  let abandoned = false;
  const stream = { preload: vi.fn(() => ({ ready: 0, needed: 3 })) };
  const left = loadPlacePicture(stream, need(1), () => {}, () => abandoned);
  await vi.advanceTimersByTimeAsync(200);
  abandoned = true;
  const asked = stream.preload.mock.calls.length;
  await vi.advanceTimersByTimeAsync(100);
  await expect(left).resolves.toBe(false);
  expect(stream.preload).toHaveBeenCalledTimes(asked);
});
