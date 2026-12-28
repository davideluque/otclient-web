// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { idle, mapFrame, type Button, type Mode } from '../lib/gamepad/mapping';
import { resetButtonNames, setDetectedPad } from '../lib/gamepad/buttonNames';
import { defaultGestures, gestureLabel, gestureThere } from '../lib/gamepad/gestures';
import { loadGestures } from '../lib/gamepad/gesturePreferences';
import { buttonFor } from '../lib/gamepad/editor';

const words = Array<string>(24).fill('');
words[0] = 'exura'; words[6] = 'exura gran'; words[12] = 'exura vita';

function pad() {
  const gestures = defaultGestures(false);
  let state = mapFrame(idle(), {pressed: new Set(), left: [0, 0], right: [0, 0]}, 'game', words, 0, undefined, gestures);
  return (now: number, pressed: Button[], {left = [0, 0], right = [0, 0], mode = 'game'}:
    {left?: [number, number]; right?: [number, number]; mode?: Mode} = {}) => {
    state = mapFrame(state, {pressed: new Set(pressed), left, right}, mode, words, now, undefined, gestures);
    return state.actions;
  };
}

describe('L1 and L2 only switch the sets', () => {
  it('a tap does nothing, however short', () => {
    for (const button of ['l1', 'l2'] as const) {
      const frame = pad();
      expect(frame(10, [button])).toEqual([]);
      expect(frame(60, [])).toEqual([]);
      expect(frame(70, [])).toEqual([]);
    }
  });

  it('casts only the spell in a quick combo, whichever button is let go first', () => {
    for (const release of [['l1'], ['cross'], []] as Button[][]) {
      const frame = pad();
      frame(10, ['l1']);
      expect(frame(30, ['l1', 'cross'])).toEqual([{cast: 'exura gran'}]);
      expect(frame(60, release)).toEqual([]);
      expect(frame(80, [])).toEqual([]);
    }
  });

  it('ignores taps saved for the other way to use the sticks as well, and keeps the rest', () => {
    localStorage.setItem('jamera.controllerGestures.classic', JSON.stringify({ l1: {press: 'exura'}, l2: {press: 'action:next', hold: ''}, l3: {press: 'exura vita'} }));
    localStorage.setItem('jamera.classicSticks', '1');
    const gestures = loadGestures();
    localStorage.clear();
    expect(gestures.l3.press).toBe('exura vita');
    let state = mapFrame(idle(), {pressed: new Set(), left: [0, 0], right: [0, 0]}, 'game', words, 0, undefined, gestures);
    for (const [now, button] of [[10, 'l1'], [60, null], [70, 'l2'], [120, null], [130, null]] as const) {
      state = mapFrame(state, {pressed: new Set<Button>(button ? [button] : []), left: [0, 0], right: [0, 0]}, 'game', words, now, undefined, gestures);
      expect(state.actions).toEqual([]);
    }
  });

  it('previous and next target can go on any other button, also with a tap saved from before', () => {
    localStorage.setItem('jamera.controllerGestures.default', JSON.stringify({ l1: {press: 'exura'}, l1Create: {press: 'action:previous'} }));
    const gestures = loadGestures();
    expect(gestures).not.toHaveProperty('l1');
    expect(buttonFor('action:previous', words, gestures)).toBe(gestureLabel('l1Create'));
    expect(buttonFor('action:next', words, defaultGestures(false))).toBe(gestureLabel('l3'));
    localStorage.clear();
  });
});

it('takes the next preset with the same button on every pad, and never with one of a fight (#966)', () => {
  const gestures = defaultGestures(false);
  for (const [id, label, touch] of [
    ['DualSense (Vendor: 054c Product: 0ce6)', 'L2 + Create', true], ['Xbox (Vendor: 045e Product: 0b13)', 'LT + View', false], ['Pro Controller (Vendor: 057e Product: 2009)', 'ZL + −', false],
  ] as const) {
    setDetectedPad(id);
    expect(gestureLabel('l2Create')).toBe(label);
    expect([gestureThere('l2Create', false, true), gestureThere('l2Create', false, false), gestureThere('create', false, true)]).toEqual([true, false, false]);
    expect(gestureThere('l1Touchpad', true, false)).toBe(touch);
  }
  resetButtonNames();
  const step = pad();
  expect(gestures.l1Create.press).toBe('action:inventory');
  step(10, ['l2']);
  expect(step(20, ['l2', 'create'])).toEqual(['next-preset']);
  expect(step(900, ['l2', 'create'])).toEqual([]); // No quick phrases either.
  step(910, []);
  step(920, ['create']);
  expect(step(960, [])).toEqual(['full-chat']);
});

it('does the same with both sticks pressed while a set is held (#966)', () => {
  for (const held of [[], ['l1'], ['l2'], ['l1', 'l2']] as Button[][]) {
    const step = pad();
    step(10, held);
    step(20, [...held, 'r3']);
    expect(step(60, held)).toEqual(['use']);
    step(70, [...held, 'r3']); step(500, [...held, 'r3']);
    expect(step(580, [...held, 'r3'])).toEqual(['battle']);
    step(600, held);
    step(610, [...held, 'l3']);
    expect(step(650, held)).toEqual(['next']);
  }
});

it('a stick already pressed keeps its press when L1 comes or goes', () => {
  const step = pad();
  step(10, ['r3']); step(20, ['r3', 'l1']);
  expect(step(60, ['l1'])).toEqual(['use']);
});

for (const held of [['l1'], ['l2'], ['l1','l2']] as Button[][]) it('keeps a trigger pull in its original set with ' + held.join('+'), () => {
  const step = pad();
  step(0, held);
  expect(step(20, [...held, 'r2'])).toEqual([]);
  expect(step(40, ['r2'])).toEqual([]);
  step(60, []);
  expect(step(80, ['r2'])).toEqual(['next']);
  expect(step(100, [...held, 'r2'])).toEqual([]);
  expect(step(120, [])).toEqual([]);
});
