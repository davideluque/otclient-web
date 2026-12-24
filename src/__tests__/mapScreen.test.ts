// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openMapScreen, type MapScreen } from '../lib/jamera/mapScreen';
import type { MapMemory } from '../lib/jamera/minimapBinding';

let map: MapScreen, now = 0;
const walkTo = vi.fn<(to: { x: number; y: number; z: number }) => Promise<string | null>>(async () => 'There is no way.');
const closed = vi.fn();
beforeEach(() => {
  now = 0;
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  walkTo.mockClear(); closed.mockClear();
  const memory = { chunk: () => null, revision: () => 0, ground: () => 0, seen: () => true, need: async () => {}, ready: () => true, hold: () => {}, view: () => {} } as unknown as MapMemory;
  map = openMapScreen({ memory, player: () => ({ x: 100, y: 100, z: 7 }), walkTo, buttonName: () => null, closed });
});
afterEach(() => { map.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });

function push(x: number, frames: number) {
  for (let i = 0; i < frames; i++) {
    const event = new CustomEvent('pad-stick', { detail: { x, y: 0, ms: 16 } });
    Object.defineProperty(event, 'timeStamp', { value: now += 16 });
    map.el.dispatchEvent(event);
  }
}
const press = (input: string) => map.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false, keys: false } }));
/** Where cross would walk: the tile in the middle. */
const middle = () => { press('activate'); return walkTo.mock.calls[walkTo.mock.calls.length - 1][0]; };

it('moves a little on a short push and far on a long one', () => {
  push(1, 6);
  const short = middle().x - 100;
  expect(short).toBeLessThanOrEqual(3);
  now += 1000;
  push(1, 120);
  expect(middle().x - 100 - short).toBeGreaterThan(80);
  press('square');
  walkTo.mockClear();
  press('activate');
  expect(walkTo).not.toHaveBeenCalled();
  expect(map.el.querySelector('.map-note')!.textContent).toBe('You are already here.');
});

it('changes the floor, says why it does not walk, and closes', async () => {
  press('up');
  expect(middle().z).toBe(6);
  await Promise.resolve(); await Promise.resolve();
  expect(map.el.querySelector('.map-note')!.textContent).toBe('There is no way.');
  press('back');
  expect(closed).toHaveBeenCalledOnce();
});

it('walks for a tap, not when a second finger joins', () => {
  const view = map.el.querySelector<HTMLElement>('.map-view')!;
  view.setPointerCapture = () => {};
  const finger = (type: string, id: number) => {
    const event = new MouseEvent(type, { button: 0, bubbles: true, clientX: 10, clientY: 10 });
    Object.defineProperty(event, 'pointerId', { value: id });
    view.dispatchEvent(event);
  };
  finger('pointerdown', 1); finger('pointerdown', 2); finger('pointerup', 2); finger('pointerup', 1);
  expect(walkTo).not.toHaveBeenCalled();
  finger('pointerdown', 3); finger('pointerup', 3);
  expect(walkTo).toHaveBeenCalledOnce();
});
