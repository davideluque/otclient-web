import { expect, it } from 'vitest';
import { gestureFrame, defaultGestures, pollGesture } from '../lib/gamepad/gestures';
import { DEFAULT_HOLD_MS, RING_MS } from '../lib/holdTime';
import type { Snapshot, Button } from '../lib/gamepad/mapping';

/** `picks`: a player who put the next target on R3 and stop on L3, without a hold. */
function driver(picks = false) {
  const bindings = defaultGestures();
  if (picks) Object.assign(bindings, { r3: { press: 'action:next', hold: '' }, l3: { press: 'action:stop', hold: '' } });
  let state: ReturnType<typeof gestureFrame> | undefined;
  function frame(time: number, pressed: Button[] = [], right: Snapshot['right'] = [0,0], enabled = true) {
    state = gestureFrame(state, {pressed:new Set(pressed), left:[0,0], right}, enabled, bindings, time);
    return state.bindings;
  }
  return {bindings, frame};
}

it('a short L3 press selects once on release and a long hold only stops', () => {
  const {frame} = driver();
  expect(frame(0,['l3'])).toEqual([]);
  expect(frame(100)).toEqual(['action:next']);
  expect(frame(150)).toEqual([]);
  frame(200,['l3']);
  expect(frame(200 + DEFAULT_HOLD_MS,['l3'])).toEqual(['action:stop']);
  expect(frame(1200,['l3'])).toEqual([]);
  expect(frame(1300)).toEqual([]);
});

it('does not infer a hold from a slow frame that first samples a release', () => {
  const {frame} = driver();
  frame(20,['l3']);
  expect(frame(DEFAULT_HOLD_MS+40)).toEqual(['action:next']);
});

it('cancels an armed hold across a menu change, modifier change or disconnect', () => {
  const {frame} = driver();
  frame(0,['l3']);
  frame(150,['l3'],[0,0],false);
  expect(frame(800,['l3'])).toEqual([]);
  expect(frame(820)).toEqual([]);
  frame(1000,['create']);
  expect(frame(1100,['l2','create'])).toEqual([]); // L2 + Create is another hotkey than Create.
  expect(frame(2000)).toEqual([]);
  // First snapshot of the next controller is gated by mapFrame's transition.
  const reconnected = driver().frame;
  reconnected(0,['l3'],[0,0],false);
  expect(reconnected(800)).toEqual([]);
});

it('sticks without a hold select and stop immediately', () => {
  const {frame} = driver(true);
  expect(frame(0,['r3'])).toEqual(['action:next']);
  expect(frame(60,['r3'])).toEqual([]);
  expect(frame(130,['l3'])).toEqual(['action:stop']);
});

it('fires right stick actions once per cardinal change, and requires release after UI use', () => {
  const {bindings, frame} = driver();
  bindings.stickEast.press = 'action:next';
  bindings.stickNorth.press = 'action:stop';
  expect(frame(0,[],[0.1,0])).toEqual([]);
  expect(frame(10,[],[0.75,0])).toEqual(['action:next']);
  expect(frame(20,[],[1,0.1])).toEqual([]);
  expect(frame(40,[],[0,-0.9])).toEqual(['action:stop']);
  expect(frame(60,[],[0.9,0],false)).toEqual([]);
  expect(frame(80,[],[0.9,0])).toEqual([]);
  frame(90);
  expect(frame(100,[],[0.9,0])).toEqual(['action:next']);
});

it('supports the optional touchpad and L1 chords without an extra unmodified press', () => {
  const {bindings,frame} = driver();
  bindings.touchpad = {press:'exura', hold:''};
  bindings.l1Create.press = 'utani hur';
  expect(frame(0,['touchpad'])).toEqual(['exura']);
  expect(frame(100,['l1','create'])).toEqual(['utani hur']);
  expect(frame(150,['create'])).toEqual([]);
  expect(frame(200)).toEqual([]);
});

it('opens the inventory with a short touchpad press and the map by holding it', () => {
  for (const picks of [false,true]) {
    const {frame} = driver(picks);
    expect(frame(0,['touchpad'])).toEqual([]);
    expect(frame(100)).toEqual(['action:inventory']);
    frame(200,['touchpad']);
    expect(frame(700,['touchpad'])).toEqual(['action:map']);
    expect(frame(900)).toEqual([]);
  }
});

it('the next target on R3 works in every set, and stop wins simultaneous stick clicks', () => {
  const {frame}=driver(true);
  expect(frame(10,['l1','r3'])).toEqual(['action:next']);
  frame(20);
  expect(frame(30,['l1','l2','l3'])).toEqual(['action:stop']);
  frame(40);
  expect(frame(50,['l3','r3'])).toEqual(['action:stop']);
  frame(60);
  expect(frame(70,['l1','l3','r3'])).toEqual(['action:stop']);
});

it('releases a short chord exactly once when its modifier and click lift together', () => {
  const {bindings, frame} = driver();
  bindings.l1Create = { press: 'action:stop', hold: 'exura' };
  expect(frame(0, ['l1','create'])).toEqual([]);
  expect(frame(100)).toEqual(['action:stop']);
  expect(frame(200)).toEqual([]);
});

it.each([[199,'action:next'],[200,null],[499,null]])('L3 let go after %i ms', (ms, fires) => {
  const {frame} = driver();
  frame(0,['l3']);
  frame(ms,['l3']);
  expect(frame(ms + 1)).toEqual(fires ? [fires] : []);
});

it('fires the hold at 500 ms, once, and nothing on release', () => {
  const {frame} = driver();
  frame(0,['l3']);
  expect(frame(499,['l3'])).toEqual([]);
  expect(frame(500,['l3'])).toEqual(['action:stop']);
  expect(frame(900,['l3'])).toEqual([]);
  expect(frame(910)).toEqual([]);
});

it('counts quick taps right before and right after a hold', () => {
  const {frame} = driver();
  frame(0,['l3']);
  expect(frame(60)).toEqual(['action:next']);
  frame(80,['l3']); frame(300,['l3']);
  expect(frame(580,['l3'])).toEqual(['action:stop']);
  expect(frame(600)).toEqual([]);
  frame(620,['l3']);
  expect(frame(680)).toEqual(['action:next']);
});

it('a button with one action never waits and is never cancelled by a slow release', () => {
  const one = {press:'exura', hold:''};
  const down = pollGesture(undefined,'cross',true,true,one,0);
  expect(down.binding).toBe('exura');
  const held = pollGesture(down.down,'cross',true,true,one,RING_MS + 50);
  expect(held.down?.ring).toBeUndefined();
});

it('waits as long as the player chose', () => {
  const both = {press:'a', hold:'b'};
  const down = pollGesture(undefined,'cross',true,true,both,0,300).down;
  expect(pollGesture(down,'cross',true,true,both,299,300).binding).toBeUndefined();
  expect(pollGesture(down,'cross',true,true,both,300,300).binding).toBe('b');
});
