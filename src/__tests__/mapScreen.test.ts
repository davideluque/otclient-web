// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openMapScreen, type MapScreen } from '../lib/jamera/mapScreen';
import type { PanelButtonName } from '../lib/ui/gamePanel';
import type { MapMemory } from '../lib/jamera/minimapBinding';
import { openMarkers } from '../lib/map/markers';
import type { WholeMap } from '../lib/map/wholeMapLayer';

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
function open(chunk: { cells: Uint8Array; revision: number } | null = null, wholeMap?: WholeMap, buttonName: PanelButtonName | null = null): void {
  const memory = { chunk: () => chunk, revision: () => 0, ground: () => 0, seen: () => true, need: async () => {}, ready: () => true, hold: () => {}, view: () => {} } as unknown as MapMemory;
  map = openMapScreen({ memory, markers: openMarkers('here/Trinity'), player: () => ({ x: 100, y: 100, z: 7 }), walkTo, buttonName: () => buttonName, closed, wholeMap });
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

/** A host with the whole map, and what the large map asks of it. */
function wholeMapHost(there: boolean | Promise<boolean> = true) {
  const picture = {} as ImageBitmap, layers: { floors: number[]; closed: boolean; changed(): void; failed(): void }[] = [];
  const wholeMap: WholeMap = {
    find: async () => there,
    open(changed, failed) {
      const layer = { floors: [] as number[], closed: false, changed, failed };
      layers.push(layer);
      return { view: z => { layer.floors.push(z); }, part: () => picture, close: () => { layer.closed = true; } };
    },
  };
  return { wholeMap, layers, picture };
}
const wholeButton = () => map.el.querySelector<HTMLButtonElement>('[data-do=whole]')!;
const hint = () => map.el.querySelector('.gp-hints')!.textContent;
const names = ((button: string) => button) as PanelButtonName;

it('has the button for the whole map only where the host has the files', async () => {
  expect(wholeButton().hidden).toBe(true); // This host cannot have it at all.
  for (const there of [false, true]) {
    const { wholeMap, layers } = wholeMapHost(there);
    map.close();
    open(null, wholeMap, names);
    expect(wholeButton().hidden).toBe(true); // Not known yet.
    press('triangle');
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(wholeButton().hidden).toBe(!there);
    expect(hint()!.includes('Show whole map')).toBe(there);
    expect(layers).toHaveLength(0);
    press('triangle');
    expect(layers).toHaveLength(there ? 1 : 0);
  }
});

it('switches the whole map with triangle or the button, and remembers the choice', async () => {
  const { wholeMap, layers } = wholeMapHost();
  const reopen = async () => { map.close(); open(null, wholeMap, names); await vi.waitFor(() => expect(wholeButton().hidden).toBe(false)); };
  await reopen();
  expect(wholeButton().getAttribute('aria-pressed')).toBe('false');
  press('triangle');
  expect([layers.length, wholeButton().getAttribute('aria-pressed')]).toEqual([1, 'true']);
  expect(hint()).toContain('Hide whole map');
  map.close();
  expect(layers[0].closed).toBe(true);
  await reopen();
  expect([layers.length, wholeButton().getAttribute('aria-pressed')]).toEqual([2, 'true']);
  wholeButton().click();
  expect([layers[1].closed, wholeButton().getAttribute('aria-pressed')]).toEqual([true, 'false']);
  await reopen();
  expect([layers.length, wholeButton().getAttribute('aria-pressed')]).toEqual([2, 'false']);
  // Not while a marker is being edited.
  press('hold-cross');
  await panel();
  press('triangle'); wholeButton().click();
  expect(layers).toHaveLength(2);
});

it('says that the whole map did not load, and goes on', async () => {
  const { wholeMap, layers } = wholeMapHost();
  map.close();
  open(null, wholeMap);
  await vi.waitFor(() => expect(wholeButton().hidden).toBe(false));
  wholeButton().click();
  layers[0].failed();
  expect(map.el.querySelector('.map-note')!.textContent).toBe('The whole map did not load.');
  press('l1');
  expect(middle().z).toBe(6);
});

it('does nothing when the host answers after the map closed', async () => {
  localStorage.setItem('jamera.map.whole', '1');
  let answer!: (there: boolean) => void;
  const { wholeMap, layers } = wholeMapHost(new Promise(done => { answer = done; }));
  map.close();
  open(null, wholeMap);
  map.close();
  answer(true);
  await new Promise(done => setTimeout(done, 10));
  expect(layers).toHaveLength(0);
});

it('draws the whole map darker and under what was explored, on the floor in view', async () => {
  map.close();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  const { wholeMap, layers, picture } = wholeMapHost();
  let light = 1, drawn: [what: string, light: number][] = [];
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation((() => new Proxy({} as Record<string, unknown>, {
    get: (_, name) => name === 'drawImage' ? (from: unknown, ...at: number[]) => { if (at.length === 4) drawn.push([from === picture ? 'whole' : 'explored', light]); }
      : name === 'createImageData' ? (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }) : () => {},
    set: (_, name, value) => { if (name === 'globalAlpha') light = value as number; return true; },
  })) as never);
  let paint = () => {};
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { paint = run; return 1; });
  open({ cells: new Uint8Array(256 * 256), revision: 1 }, wholeMap);
  await vi.waitFor(() => expect(wholeButton().hidden).toBe(false));
  const repaint = () => { drawn = []; paint(); return [...drawn]; };
  expect(new Set(repaint().map(([what]) => what))).toEqual(new Set(['explored']));
  press('triangle');
  const both = repaint();
  expect(both.slice(0, 2).map(([what]) => what)).toEqual(['whole', 'explored']);
  expect(both[0][1]).toBeLessThan(.8);
  expect(both[1][1]).toBe(1);
  press('l1');
  repaint();
  expect(layers[0].floors).toEqual([7, 6]);
});
