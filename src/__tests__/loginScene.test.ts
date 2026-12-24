// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { personAt, startLoginScene } from '../lib/jamera/loginScene';
import { orderAt, type Cut, type LoginPerson } from '../lib/jamera/loginSceneFile';

/** Standing at x 0, a stride of four at 1 to 4; y is the direction. */
const poses = [0, 1, 2, 3].map(y => [0, 1, 2, 3, 4].map((x): Cut => [x, y]));
const walker: LoginPerson = { width: 64, height: 64, dx: -32, dy: -32, poses, path: [[2, 2], [3, 2], [3, 3]], face: 2, stepMs: 400, restMs: 1000, startMs: 0 };

afterEach(() => { vi.unstubAllGlobals(); });

it('walks to the end of the way, rests, and comes back', () => {
  expect(personAt(walker, 0)).toMatchObject({ x: 32, y: 32, cut: [1, 1], order: orderAt(3, 2) });
  expect(personAt(walker, 200)).toMatchObject({ x: 48, y: 32, cut: [2, 1] });
  expect(personAt(walker, 600)).toMatchObject({ x: 64, y: 48, order: orderAt(3, 3) });
  expect(personAt(walker, 600).cut[1]).toBe(2);
  expect(personAt(walker, 1200)).toMatchObject({ x: 64, y: 64, cut: [0, 2] });
  expect(personAt(walker, 1800 + 200)).toMatchObject({ x: 64, y: 48, cut: [2, 0] });
  expect(personAt(walker, 1800 + 600).cut[1]).toBe(3);
  expect(personAt(walker, 3600)).toEqual(personAt(walker, 0));
});

it('lets someone with one tile stand and look', () => {
  expect(personAt({ ...walker, path: [[1, 1]], face: 3 }, 5000)).toMatchObject({ x: 0, y: 0, cut: [0, 3] });
});

it('leaves the plain background where the private files are not there', async () => {
  const host = document.createElement('div');
  for (const answer of [{ ok: false }, { ok: true, json: async () => { throw new Error('a page, not JSON'); } }, { ok: true, json: async () => ({ format: 'other' }) }]) {
    vi.stubGlobal('fetch', async () => answer);
    expect(await startLoginScene(host, '/assets/860/login-scene.json', () => true)).toBeNull();
  }
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  expect(await startLoginScene(host, '/assets/860/login-scene.json', () => true)).toBeNull();
  expect(host.children).toHaveLength(0);
});
