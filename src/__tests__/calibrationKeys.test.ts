// @vitest-environment happy-dom
// The calibration in the running controller support: the keys a TV sends for the pad's buttons, and asking again (#944).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';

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

function setup(tv: boolean) {
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList;
  });
  const pad = {index:0, id:'Unknown', mapping:'', connected:true, axes:[0,0],
    buttons:Array.from({length:12}, () => ({pressed:false, value:0}))};
  vi.stubGlobal('navigator', {getGamepads: () => [pad]});
  controller = mountController(tv, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  const pass = (ms: number) => { for (let spent = 0; spent < ms; spent += 20) { vi.advanceTimersByTime(20); frame(performance.now()); } };
  const press = (i: number, pressed: boolean) => { pad.buttons[i] = {pressed, value:Number(pressed)}; };
  const tap = (i: number) => { press(i, true); pass(60); press(i, false); pass(400); };
  const key = (keyCode: number, name: string) => (document.activeElement ?? document.body)
    .dispatchEvent(new KeyboardEvent('keydown', {key:name, keyCode, bubbles:true, cancelable:true}));
  const wizard = () => document.querySelector('[aria-label="Calibrate controller"]');
  pass(100);
  return {pad, pass, press, tap, key, wizard};
}

it('a TV that sends Enter or Back for a button of the pad skips and cancels nothing', () => {
  const t = setup(true);
  t.tap(3);
  expect(t.wizard()?.textContent).toContain('1 of 25');
  t.key(13, 'Enter'); t.pass(20); t.press(0, true); t.pass(40); t.key(13, 'Enter'); t.press(0, false); t.pass(400);
  expect(t.wizard()?.textContent).toContain('2 of 25');
  t.press(1, true); t.pass(40); t.press(1, false); t.pass(20); t.key(461, 'GoBack'); t.pass(400);
  expect(t.wizard()?.textContent).toContain('3 of 25');
});

it("the remote's own OK and Back still work", () => {
  const t = setup(true);
  t.key(13, 'Enter'); t.pass(500);
  expect(t.wizard()?.textContent).toContain('1 of 25');
  t.key(13, 'Enter'); t.pass(500);
  expect(t.wizard()?.textContent).toContain('2 of 25');
  t.key(461, 'GoBack'); t.pass(200);
  expect(t.wizard()).toBeNull();
});

it('asks again only for a new press, also of a button that reports only its travel', () => {
  const t = setup(false);
  const travel = (value: number) => { t.pad.buttons[5] = {pressed:false, value}; };
  travel(.9); t.pass(3300);
  expect(t.wizard()).toBeNull();
  t.press(5, true); t.pass(200);
  expect(t.wizard()).toBeNull();
  travel(0); t.pass(100);
  travel(.9); t.pass(60);
  expect(t.wizard()?.textContent).toContain('Press any button to start');
});

it('a known controller connected after a cancel works at once', () => {
  const t = setup(false);
  t.press(5, true); t.pass(3300); t.press(5, false); t.pass(100);
  expect(t.wizard()).toBeNull();
  Object.assign(t.pad, {id:'Standard', mapping:'standard', axes:[0,0,0,0], buttons:Array.from({length:17}, () => ({pressed:false, value:0}))});
  t.pass(100); t.press(0, true); t.pass(100);
  expect(t.wizard()).toBeNull();
  expect(document.documentElement.classList.contains('pad-playing')).toBe(true);
});
