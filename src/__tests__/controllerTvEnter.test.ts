// @vitest-environment happy-dom
// #832: some TVs send an Enter of their own for cross, before or after the pad reports it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';
import type { PadInputDetail } from '../lib/ui/gamePanel';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  controller?.destroy();
  controller = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup() {
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList;
  });
  const pad = {index:0, id:'Test', mapping:'standard', connected:true, axes:[0,0,0,0],
    buttons:Array.from({length:18}, () => ({pressed:false, value:0}))};
  vi.stubGlobal('navigator', {getGamepads: () => [pad]});
  const surface = document.createElement('div');
  surface.setAttribute('role', 'dialog');
  surface.dataset.padInput = '';
  surface.dataset.padHolds = 'cross';
  surface.innerHTML = '<div tabindex="0" data-gp-list></div>';
  const got: string[] = [];
  surface.addEventListener('pad-input', event => { event.preventDefault(); got.push((event as CustomEvent<PadInputDetail>).detail.input); });
  document.body.append(surface);
  const list = surface.firstElementChild as HTMLElement;
  list.focus();
  const native = vi.fn(); // What the surface itself would do with a key.
  list.addEventListener('keydown', native);
  const enter = (repeat = false) => list.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, repeat}));
  controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  /** Lets time pass with a look at the pad every 20 ms. */
  const pass = (ms: number) => { for (let spent = 0; spent < ms; spent += 20) { vi.advanceTimersByTime(20); frame(performance.now()); } };
  const cross = (pressed: boolean) => { pad.buttons[0] = {pressed, value:Number(pressed)}; };
  pass(100);
  return {pass, cross, enter, got, native};
}

it('a hold stays a hold when the TV sends its Enter first', () => {
  const t = setup();
  t.enter(); t.pass(20);
  t.cross(true); t.pass(200); t.enter(true); t.pass(400);
  expect(t.got).toEqual(['hold-cross']);
  t.cross(false); t.pass(200);
  expect(t.got).toEqual(['hold-cross']);
  expect(t.native).not.toHaveBeenCalled();
});

it('a tap acts once, whichever of the two comes first', () => {
  const t = setup();
  t.enter(); t.pass(20); t.cross(true); t.pass(60); t.cross(false); t.pass(200);
  expect(t.got).toEqual(['activate']);
  t.cross(true); t.pass(20); t.enter(); t.pass(60); t.cross(false); t.pass(200);
  expect(t.got).toEqual(['activate', 'activate']);
  expect(t.native).not.toHaveBeenCalled();
});

it('OK on a remote still works, a moment later', () => {
  const t = setup();
  t.enter();
  expect(t.got).toEqual([]);
  t.pass(100);
  expect(t.got).toEqual(['activate']);
});
