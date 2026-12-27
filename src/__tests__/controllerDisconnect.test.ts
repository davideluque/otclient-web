// @vitest-environment happy-dom
// #717 review: input switching on unplug, per-stick edges and dialog cleanup.
import { afterEach, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { familyListenerCount, resetButtonNames } from '../lib/gamepad/buttonNames';
import { back, dialog } from '../lib/gamepad/focus';
import { padUseEdges } from '../lib/gamepad/inputSource';

let controller: ReturnType<typeof mountController> | undefined;
afterEach(() => {
  controller?.destroy();
  controller = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  resetButtonNames();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function harness(pads: () => unknown[]) {
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('navigator', {getGamepads: pads});
  return (time: number) => frame(time);
}
const pad = () => ({index:0, id:'Xbox Wireless Controller', mapping:'standard', connected:true, axes:[0,0,0,0],
  buttons:Array.from({length:18}, () => ({pressed:false, value:0}))});

it('a pad unplugged before the first frame leaves controller input on a computer', () => {
  const tick = harness(() => []);
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  expect(document.documentElement.classList.contains('pad-input')).toBe(true);
  tick(0);
  expect(document.documentElement.classList.contains('pad-input')).toBe(false);
  expect(document.querySelector('[data-pad-dialog]')).toBeNull();
});

it('a TV keeps the controller look when no pad is there yet', () => {
  const tick = harness(() => []);
  controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  tick(0);
  expect(document.documentElement.classList.contains('pad-input')).toBe(true);
});

it('leaving the game closes the input tester through its cleanup', () => {
  const connected = pad();
  const tick = harness(() => [connected]);
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  tick(0);
  const before = familyListenerCount();
  controller.showTester();
  expect(familyListenerCount()).toBe(before + 2); // its hints and its button names
  controller.leave(false);
  expect(document.querySelector('[aria-label="Test buttons"]')).toBeNull();
  expect(familyListenerCount()).toBe(before);
});

it('backing out of the on-screen keyboard runs its close cleanups', () => {
  const panel = dialog('Enter text');
  panel.el.classList.add('pad-keyboard');
  const cleanup = vi.fn();
  panel.onClose(cleanup);
  back(panel.el);
  expect(panel.el.isConnected).toBe(false);
  expect(cleanup).toHaveBeenCalledOnce();
});

it('each stick has its own edge: a held right stick does not hide a new left push', () => {
  const edges = padUseEdges(.35);
  const still: [number, number] = [0, 0];
  expect(edges.sample([], [still, [1, 0]])).toBe(true);
  expect(edges.sample([], [still, [1, 0]])).toBe(false); // mouse used meanwhile; right stick still held
  expect(edges.sample([], [[0, -1], [1, 0]])).toBe(true); // the left stick starts to walk
});

it('a paused or forgotten pad gives the menu button back until it works again (#693)', () => {
  const connected = pad();
  connected.buttons[0] = {pressed:true, value:1};
  const tick = harness(() => [connected]);
  const playing = () => document.documentElement.classList.contains('pad-playing');
  const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent === name)!;
  const f10 = () => window.dispatchEvent(new KeyboardEvent('keydown', {key:'ColorF1Green', keyCode:404} as KeyboardEventInit));
  controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  tick(0);
  expect(playing()).toBe(true);
  controller.forgetCurrent();
  expect(playing()).toBe(false);
  controller.useStandard();
  expect(playing()).toBe(true);
  f10();
  button('Continue without controller').click();
  expect(playing()).toBe(false);
  controller.useStandard();
  controller.forgetCurrent();
  controller.startCalibration();
  expect(playing()).toBe(false); // Learning: nothing it presses plays yet.
  back(document.querySelector<HTMLElement>('[data-pad-dialog]')!);
  expect(playing()).toBe(false);
  controller.useStandard();
  expect(playing()).toBe(true);
});

it('starts the calibration at the next press after the controller was forgotten, not at the one still held (#962)', () => {
  const connected = pad();
  const press = (on: boolean) => { connected.buttons[0] = {pressed:on, value:Number(on)}; };
  press(true);
  const tick = harness(() => [connected]);
  controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  tick(0);
  controller.forgetCurrent();
  tick(20);
  expect(document.querySelector('[data-pad-dialog]')).toBeNull();
  press(false); tick(40);
  press(true); tick(60);
  expect(document.querySelector('[data-pad-dialog]')).not.toBeNull();
});

it('only a connected pad in use takes the menu button and equipment off the screen (#693)', () => {
  let connected: unknown[] = [];
  const tick = harness(() => connected);
  const playing = () => document.documentElement.classList.contains('pad-playing');
  controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  tick(0);
  expect(playing()).toBe(false); // A TV with only its remote keeps the menu button.
  const used = pad();
  used.buttons[0] = {pressed:true, value:1}; // Browsers and the client take a pad at its first press.
  connected = [used];
  tick(16);
  expect(playing()).toBe(true);
  controller.destroy();
  controller = undefined;
  expect(playing()).toBe(false);
});

it('leaves the hotkeys of the game alone when a controller is connected in it, also when nothing can be saved', () => {
  const who = { id: 'server/Friend', level: () => 40, people: () => ({ party: [], nearby: [], vip: [] }) };
  characterHotkeys.enter(who);
  characterHotkeys.words[0] = 'exori gran'; // Not saved: this browser has no room.
  document.documentElement.classList.add('in-game');
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {firstPad:0});
  controller.enter({ targetId: 0 } as unknown as CombatBindingHandle, who);
  expect(characterHotkeys.words[0]).toBe('exori gran');
  document.documentElement.classList.remove('in-game');
});
