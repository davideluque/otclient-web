// @vitest-environment happy-dom
// #846: the cast is told where a turn sent just before it will make the character face.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';
import { saveBindings, loadBindings } from '../lib/gamepad/bindings';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { Direction } from '../lib/player';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => vi.useFakeTimers({toFake:['setTimeout','setInterval','clearTimeout','clearInterval']}));
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const X = 0, L1 = 4;

function setup() {
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance,'now').mockImplementation(() => now);
  const pad = {index:0, id:'DualSense (Vendor: 054c Product: 0ce6)', mapping:'standard', connected:true, axes:[0,0,0,0],
    buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  vi.stubGlobal('navigator',{getGamepads:() => [pad]});
  const words = loadBindings(); words[0] = 'exori flam'; saveBindings(words);
  const turn = vi.fn();
  const control = controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), turn, vi.fn());
  const combat = {targetId:0, cooldownUntil:() => 0, attackNextMonster:vi.fn(), manaCost:() => 0, cast:vi.fn()};
  control.enter(combat as unknown as CombatBindingHandle);
  const tick = (ms = 16) => { now += ms; frame(now); };
  const button = (index:number, down:boolean) => { pad.buttons[index] = {pressed:down,value:Number(down)}; };
  // The first press only tells the client that a controller is in use.
  button(L1,true); tick(); button(L1,false); tick();
  return {pad,combat,turn,tick,button};
}

it('standing still, a strike is cast where the character already faces', () => {
  const t = setup();
  t.button(X,true); t.tick(); t.button(X,false); t.tick();
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  expect(t.combat.cast).toHaveBeenCalledWith('exori flam');
});

it('walking east and looking south: the turn goes first and the cast knows it', () => {
  const t = setup();
  t.pad.axes = [1,0,0,1];
  t.tick(); t.tick();
  t.button(X,true); t.tick(); t.button(X,false); t.tick();
  expect(t.turn).toHaveBeenCalledWith(Direction.South);
  expect(t.combat.cast).toHaveBeenCalledWith('exori flam', Direction.South);
});

it('standing still: a turn, then the strike on a later frame, before the world shows the turn', () => {
  const t = setup();
  t.pad.axes = [0,0,0,1]; t.tick(); t.tick();
  t.pad.axes = [0,0,0,0]; t.tick();
  expect(t.turn).toHaveBeenCalledWith(Direction.South);
  t.button(X,true); t.tick(); t.button(X,false); t.tick();
  expect(t.combat.cast).toHaveBeenLastCalledWith('exori flam', Direction.South);
  // Long after, the world is trusted again.
  t.tick(2000);
  t.button(X,true); t.tick(); t.button(X,false); t.tick();
  expect(t.combat.cast).toHaveBeenLastCalledWith('exori flam');
});
