// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openMapScreen, type MapScreen } from '../lib/jamera/mapScreen';
import type { MapMemory } from '../lib/jamera/minimapBinding';
import { openMarkers } from '../lib/map/markers';

let map: MapScreen, now = 0;
const walkTo = vi.fn<(to: { x: number; y: number; z: number }) => Promise<string | null>>(async () => 'There is no way.');
const closed = vi.fn();
beforeEach(() => {
  now = 0;
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  walkTo.mockClear(); closed.mockClear();
  localStorage.clear();
  open();
});
function open(): void {
  const memory = { chunk: () => null, revision: () => 0, ground: () => 0, seen: () => true, need: async () => {}, ready: () => true, hold: () => {}, view: () => {} } as unknown as MapMemory;
  map = openMapScreen({ memory, markers: openMarkers('here/Trinity'), player: () => ({ x: 100, y: 100, z: 7 }), walkTo, buttonName: () => null, closed });
}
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
  press('l1');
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

const editor = () => document.querySelector<HTMLElement>('.marker-editor');
/** The panel is loaded when it is first wanted. */
const panel = () => vi.waitFor(() => expect(editor()).not.toBeNull());
const button = (name: string) => Array.from(editor()!.querySelectorAll('button')).find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)!;

it('pauses map controls and drops a pending tap while editing a marker', async () => {
  vi.stubGlobal('innerHeight', 720);
  const view = map.el.querySelector<HTMLElement>('.map-view')!;
  view.setPointerCapture = () => {};
  const pointer = (type: string, clientX = 10) => view.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX }));
  pointer('pointerdown');
  press('hold-cross');
  pointer('pointerup');
  pointer('pointerdown'); pointer('pointerup');
  pointer('pointerdown'); pointer('pointermove', 100); pointer('pointerup');
  view.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -600 }));
  map.el.querySelector<HTMLButtonElement>('[data-do=up]')!.click();
  map.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
  push(1, 10);
  press('activate');
  map.el.querySelector<HTMLButtonElement>('.gp-close')!.click();
  expect(walkTo).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  await panel();
  button('Cancel').click();
  expect(middle()).toEqual({ x: 100, y: 100, z: 7 });
  map.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
  expect(middle().x).toBe(108);
});

it('keeps the editor open when an earlier walk succeeds', async () => {
  walkTo.mockResolvedValueOnce(null);
  push(1, 1);
  press('activate');
  press('hold-cross');
  await panel();
  await Promise.resolve(); await Promise.resolve();
  expect(editor()).not.toBeNull();
});

it('sets a mark with a held cross, edits it and deletes it', async () => {
  press('hold-cross');
  await panel();
  expect(editor()!.getAttribute('aria-label')).toBe('New marker');
  button('Skull').click();
  expect(document.activeElement).toBe(button('Save'));
  editor()!.querySelector('input')!.value = ' Dragons ';
  button('Save').click();
  expect(editor()).toBeNull();
  expect(document.activeElement).toBe(map.el);
  expect(openMarkers('here/Trinity').list).toEqual([{ x: 100, y: 100, z: 7, icon: 'skull', text: 'Dragons' }]);
  expect(openMarkers('here/Neo').list).toEqual([]);

  press('hold-cross');
  await panel();
  expect(editor()!.getAttribute('aria-label')).toBe('Edit marker');
  expect(editor()!.querySelector('input')!.value).toBe('Dragons');
  button('Flag').click(); button('Save').click();
  expect(openMarkers('here/Trinity').list).toEqual([{ x: 100, y: 100, z: 7, icon: 'flag', text: 'Dragons' }]);

  press('hold-cross');
  await panel();
  editor()!.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input: 'triangle' } }));
  expect(editor()).toBeNull();
  expect(openMarkers('here/Trinity').list).toEqual([]);
});

it('keeps the map and takes the panel with it when it closes', async () => {
  press('hold-cross');
  press('hold-cross');
  await panel();
  expect(document.querySelectorAll('.marker-editor')).toHaveLength(1);
  editor()!.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input: 'back' } }));
  expect(editor()).toBeNull();
  expect(closed).not.toHaveBeenCalled();
  press('hold-cross');
  await panel();
  map.close();
  expect(editor()).toBeNull();
  expect(openMarkers('here/Trinity').list).toEqual([]);
});

it('shows no panel when the map closes while it still loads', async () => {
  press('hold-cross');
  map.close();
  await new Promise(done => setTimeout(done, 20));
  expect(editor()).toBeNull();
});

it('marks with the right mouse button', async () => {
  const view = map.el.querySelector<HTMLElement>('.map-view')!;
  view.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  await panel();
  expect(walkTo).not.toHaveBeenCalled();
});

it('walks to a mark near the middle, but not to one of the floor left a moment ago', () => {
  openMarkers('here/Trinity').set({ x: 101, y: 100, z: 7, icon: 'star', text: '' });
  map.close();
  open();
  push(1, 1); // Off the player, on the way to the mark.
  expect(middle()).toEqual({ x: 101, y: 100, z: 7 });
  press('l1');
  expect(middle()).toEqual({ x: 100, y: 100, z: 6 });
});

it('makes no mark beyond the edge of the world', () => {
  const view = map.el.querySelector<HTMLElement>('.map-view')!;
  view.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: -10, clientY: 10 }));
  expect(editor()).toBeNull();
});
