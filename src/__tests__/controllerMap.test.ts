// @vitest-environment jsdom
// #777: the touchpad, the sticks and the large map.
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { saveProfile, standardProfile } from '../lib/gamepad/device';
import { mountController } from '../lib/gamepad/runtime';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

let controller: ReturnType<typeof mountController> | undefined;
let tick: () => void;
let pad: { id: string; axes: number[]; buttons: { pressed: boolean; value: number }[] };
const TOUCHPAD = 17, UP = 12;
let openMap: Mock<() => void>, closeMap: Mock<() => boolean>;
beforeEach(() => {
  let frame: FrameRequestCallback = () => {}, now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  tick = () => { now += 16; frame(now); };
  pad = Object.assign({index:0, id:'DualSense (Vendor: 054c Product: 0ce6)', mapping:'standard', connected:true},
    {axes:[0,0,0,0], buttons:Array.from({length:18}, () => ({pressed:false, value:0}))});
  vi.stubGlobal('navigator', {getGamepads: () => [pad]});
  openMap = vi.fn<() => void>(); closeMap = vi.fn(() => true);
  mount();
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});
function mount() {
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), {openMap, closeMap});
  controller.enter({targetId:0, cooldownUntil:() => 0, manaCost:() => 0, cast:vi.fn()} as unknown as CombatBindingHandle);
  hold(4, true); tick(); hold(4, false); tick();
}
function hold(index: number, down: boolean) { pad.buttons[index] = {pressed:down, value:Number(down)}; }
const wait = (ms: number) => { for (let i = 0; i < ms; i += 16) tick(); };
/** Stands in for the map: what the controller sends it. */
async function map() {
  const el = document.createElement('section'), got: unknown[] = [];
  el.dataset.padInput = el.dataset.padStick = '';
  el.setAttribute('role', 'dialog');
  for (const type of ['pad-input', 'pad-stick']) el.addEventListener(type, event => { event.preventDefault(); got.push((event as CustomEvent).detail); });
  document.body.appendChild(el);
  await new Promise(done => setTimeout(done));
  tick(); tick();
  return got;
}

it('opens the map while the touchpad is held, once', () => {
  hold(TOUCHPAD, true);
  wait(300);
  expect(openMap).not.toHaveBeenCalled();
  wait(1000);
  hold(TOUCHPAD, false);
  wait(100);
  expect(openMap).toHaveBeenCalledOnce();
});

it('moves the map with both sticks and the D-pad, and sends the shoulder buttons for the floors', async () => {
  const got = await map();
  pad.axes[0] = .5; pad.axes[1] = -.8;
  tick();
  expect(got).toEqual([{x: expect.closeTo(.5, 1), y: expect.closeTo(-.8, 1), ms: 16}]);
  wait(800);
  expect(got.every(detail => 'x' in (detail as object))).toBe(true);
  pad.axes[0] = pad.axes[1] = 0; tick();
  got.length = 0;
  pad.axes[2] = 1; tick(); // The right stick.
  pad.axes[2] = 0; hold(UP, true); tick(); hold(UP, false); tick();
  expect(got).toEqual([{x: expect.closeTo(1, 1), y: 0, ms: 16}, {x: 0, y: -1, ms: 16}]);
  got.length = 0;
  hold(4, true); tick(); hold(4, false); tick(); hold(5, true); tick();
  expect(got).toEqual([expect.objectContaining({input: 'l1'}), expect.objectContaining({input: 'r1'})]);
});

it('closes the map with the touchpad, but not with the end of the press that opened it', async () => {
  hold(TOUCHPAD, true); tick();
  const got = await map();
  hold(TOUCHPAD, false); tick();
  expect(got).toEqual([]);
  hold(TOUCHPAD, true); tick();
  expect(got).toEqual([expect.objectContaining({input: 'back'})]);
});

it('moves the map with the arrows on a controller without a stick', async () => {
  const profile = standardProfile();
  for (const name of ['leftX-', 'leftY+', 'leftY-'] as const) profile[name] = null; // One way alone is no stick.
  saveProfile(pad.id, profile);
  controller?.destroy();
  mount();
  const got = await map();
  hold(UP, true); tick(); hold(UP, false); tick();
  expect(got).toEqual([{x: 0, y: -1, ms: 16}]);
  got.length = 0;
  hold(4, true); tick();
  expect(got).toEqual([expect.objectContaining({input: 'l1'})]);
});
