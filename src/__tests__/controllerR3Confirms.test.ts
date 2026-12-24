// @vitest-environment jsdom
// #772: R3 opened the panel, so R3 also confirms in it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';
import { showActionSheet } from '../lib/actionSheet';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

let controller: ReturnType<typeof mountController> | undefined;
let tick: () => void;
let pad: { axes: number[]; buttons: { pressed: boolean; value: number }[] };
const R3 = 11, X = 0;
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
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({targetId:0, cooldownUntil:() => 0, manaCost:() => 0, cast:vi.fn()} as unknown as CombatBindingHandle);
  hold(4, true); tick(); hold(4, false); tick();
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});
function hold(index: number, down: boolean) { pad.buttons[index] = {pressed:down, value:Number(down)}; }
async function open(mark: boolean) {
  const chosen = vi.fn();
  const sheet = showActionSheet({title:'Tile actions', actions:[{label:'Look', onSelect:chosen}]});
  if (mark) sheet.el.dataset.padR3 = '';
  sheet.el.querySelector('button')!.focus();
  await new Promise(done => setTimeout(done)); // The controller notices new panels through an observer.
  tick();
  return chosen;
}

it('confirms with a new press, not with the end of the one that opened the menu', async () => {
  hold(R3, true); tick();
  const chosen = await open(true);
  hold(R3, false); tick();
  expect(chosen).not.toHaveBeenCalled();
  hold(R3, true); tick();
  expect(chosen).toHaveBeenCalledOnce();
});

it('ignores a press while the stick is tilted', async () => {
  const chosen = await open(true);
  pad.axes[2] = .6; hold(R3, true); tick();
  pad.axes[2] = 0; tick();
  expect(chosen).not.toHaveBeenCalled();
});

it('leaves every other panel to the usual button', async () => {
  const chosen = await open(false);
  hold(R3, true); tick(); hold(R3, false); tick();
  expect(chosen).not.toHaveBeenCalled();
  hold(X, true); tick();
  expect(chosen).toHaveBeenCalledOnce();
});
