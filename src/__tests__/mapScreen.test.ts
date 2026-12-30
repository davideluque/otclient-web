// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openMapScreen, pinchShift, pinchZoom, type MapScreen } from '../lib/jamera/mapScreen';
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
function open(chunk: { cells: Uint8Array; revision: number } | null = null): void {
  const memory = { chunk: () => chunk, revision: () => 0, ground: () => 0, seen: () => true, need: async () => {}, ready: () => true, hold: () => {}, view: () => {} } as unknown as MapMemory;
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

it('sets no marker while the M that opened it is still held, or with Ctrl', () => {
  const m = (init: KeyboardEventInit = {}) => map.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true, cancelable: true, ...init }));
  const marking = () => map.el.querySelector('button')!.disabled;
  m({ repeat: true }); m({ repeat: true }); m({ ctrlKey: true });
  expect(marking()).toBe(false);
  m();
  expect(marking()).toBe(true);
});

it('goes one floor a press, however long the button is held', () => {
  const held = (input: string) => map.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: true, keys: false } }));
  press('l2'); held('l2'); held('l2');
  expect(middle().z).toBe(8);
  press('l1');
  expect(middle().z).toBe(7);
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
  map.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight' }));
  expect(middle().x).toBe(108);
});

it('moves with every key that walks, and the character behind it stays', () => {
  const toTheGame = vi.fn();
  window.addEventListener('keydown', toTheGame);
  const send = (code: string, more: KeyboardEventInit = {}) => map.el.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...more }));
  send('KeyD');
  const east = middle();
  expect(east.x).toBeGreaterThan(105);
  expect(east.y).toBe(100);
  send('KeyE');
  expect(middle().x).toBeGreaterThan(east.x + 5);
  expect(middle().y).toBeLessThan(95);
  send('Numpad1');
  expect(middle()).toEqual(east);
  expect(toTheGame).not.toHaveBeenCalled();
  send('KeyC', { ctrlKey: true }); // The browser copies.
  expect(middle()).toEqual(east);
  window.removeEventListener('keydown', toTheGame);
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

it('writes the pieces of the map in a small canvas in main memory, never on the graphics card', () => {
  map.close();
  const written: { pixels: number; memory?: boolean; top: number }[] = [], copied: number[] = [];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement, _kind: string, options?: CanvasRenderingContext2DSettings) {
    const known: Record<string, unknown> = {
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (_image: ImageData, _x: number, y: number) => written.push({ pixels: this.width * this.height, memory: options?.willReadFrequently, top: Math.abs(y) }),
      drawImage: (from: HTMLCanvasElement, _x: number, y: number) => { if (from.height < 256) copied.push(y); },
    };
    return new Proxy(known, { get: (_, name: string) => known[name] ?? (() => {}) });
  } as never);
  let paint = () => {};
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { paint = run; return 1; });
  open({ cells: new Uint8Array(256 * 256), revision: 1 });
  paint();
  // Chromium 79 knows only the size: from 128 x 129 pixels on it uses the graphics card.
  for (const { pixels, memory } of written) { expect(pixels).toBeLessThan(128 * 129); expect(memory).toBe(true); }
  expect(written.slice(0, 4).map(({ top }) => top)).toEqual([0, 64, 128, 192]);
  expect(copied.slice(0, 4)).toEqual([0, 64, 128, 192]);
});

it('scales with finger distance and picks the nearest rendered button step', () => {
  expect(pinchZoom(6, 40, 70, 1)).toEqual({ tile: 10.5, zoom: 5 });
  expect(pinchZoom(6, 40, 65, 1)).toEqual({ tile: 9.75, zoom: 4 });
  expect(pinchZoom(3, 10, 12, 390 / 720)).toEqual({ tile: 3.6, zoom: 4 });
  expect(pinchZoom(7, 10, 50, 844 / 720)).toEqual({ tile: 21, zoom: 6 });
  expect(pinchZoom(3, 80, 0, 390 / 720)).toEqual({ tile: 1, zoom: 0 });
  expect(pinchZoom(6, 0, 0, 1)).toEqual({ tile: 6, zoom: 3 });
});

it('keeps the same tile under the moving midpoint, including the last adjustment to a step', () => {
  // The midpoint starts 30 pixels left of centre, then moves 12 pixels right.
  const shift = pinchShift(-30, -18, 6, 10.5);
  expect(shift / 10.5 + -18 / 10.5).toBeCloseTo(-30 / 6);
  expect(pinchShift(14, 21, 6, 6)).toBe(-7);
  expect(shift / 10.5 + pinchShift(-18, -18, 10.5, 12) / 12 + -18 / 12).toBeCloseTo(-30 / 6);
});

it('waits for the last finger and eases around the midpoint even after a cancellation', () => {
  vi.stubGlobal('innerHeight', 720);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  let paint = () => {};
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { paint = run; return 1; });
  const view = map.el.querySelector<HTMLElement>('.map-view')!;
  view.setPointerCapture = () => {};
  const finger = (type: string, pointerId: number, clientX: number) => view.dispatchEvent(
    new PointerEvent(type, { pointerType: 'touch', pointerId, clientX }),
  );
  // The midpoint is 240 pixels right of centre, over 140.5. Scale from 6 to 10.5, then settle at 12.
  finger('pointerdown', 1, 200); finger('pointerdown', 2, 280);
  finger('pointermove', 1, 170); finger('pointermove', 2, 310);
  finger('pointercancel', 1, 170);
  now = 300; paint();
  finger('pointerup', 2, 310);
  expect(walkTo).not.toHaveBeenCalled();
  expect(middle().x).toBe(117);
  now += 70; paint();
  expect(middle().x).toBe(119);
  now += 70; paint();
  expect(middle().x).toBe(120);
});
