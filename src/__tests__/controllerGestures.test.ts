import { expect, it } from 'vitest';
import { gestureFrame, defaultGestures, GESTURE_HOLD_MS } from '../lib/gamepad/gestures';
import type { Snapshot, Button } from '../lib/gamepad/mapping';

function driver(classic = false) {
  const bindings = defaultGestures(classic);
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
  expect(frame(200 + GESTURE_HOLD_MS,['l3'])).toEqual(['action:stop']);
  expect(frame(1200,['l3'])).toEqual([]);
  expect(frame(1300)).toEqual([]);
});

it('does not infer a hold from a slow frame that first samples a release', () => {
  const {frame} = driver();
  frame(20,['l3']);
  expect(frame(GESTURE_HOLD_MS+40)).toEqual(['action:next']);
});

it('cancels an armed hold across a menu change, modifier change or disconnect', () => {
  const {frame} = driver();
  frame(0,['l3']);
  frame(150,['l3'],[0,0],false);
  expect(frame(800,['l3'])).toEqual([]);
  expect(frame(820)).toEqual([]);
  frame(1000,['l3']);
  expect(frame(1100,['l1','l3'])).toEqual([]);
  expect(frame(2000)).toEqual([]);
  // First snapshot of the next controller is gated by mapFrame's transition.
  const reconnected = driver().frame;
  reconnected(0,['l3'],[0,0],false);
  expect(reconnected(800)).toEqual([]);
});

it('classic sticks select and stop immediately on their previous physical buttons', () => {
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
  bindings.l1L3.press = 'utani hur';
  expect(frame(0,['touchpad'])).toEqual(['exura']);
  expect(frame(100,['l1','l3'])).toEqual(['utani hur']);
  expect(frame(150,['l3'])).toEqual([]);
  expect(frame(200)).toEqual([]);
});

it('opens the inventory with a short touchpad press and the map by holding it', () => {
  for (const classic of [false,true]) {
    const {frame} = driver(classic);
    expect(frame(0,['touchpad'])).toEqual([]);
    expect(frame(100)).toEqual(['action:inventory']);
    frame(200,['touchpad']);
    expect(frame(700,['touchpad'])).toEqual(['action:map']);
    expect(frame(900)).toEqual([]);
  }
});

it('The R3-picks-the-target layout preserves targeting on modifier layers and stop wins simultaneous stick clicks', () => {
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
  bindings.l1L3 = { press: 'action:stop', hold: 'exura' };
  expect(frame(0, ['l1','l3'])).toEqual([]);
  expect(frame(100)).toEqual(['action:stop']);
  expect(frame(200)).toEqual([]);
});
