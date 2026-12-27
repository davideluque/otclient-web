// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
import { defaultGestures } from '../lib/gamepad/gestures';
import { whileFull } from './fullStorage';
afterEach(() => localStorage.clear());

it('only saves what a player changed', () => {
  const bindings = loadGestures();
  bindings.r3.hold = 'exura';
  bindings.l3.press = '';
  saveGestures(bindings);
  expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default')!)).toEqual({
    r3:{hold:'exura'}, l3:{press:''},
  });
  expect(loadGestures()).toEqual(bindings);
});

it('keeps the buttons of a player who had "R3 picks the target" on, now that the setting is gone (#966)', () => {
  localStorage.setItem('jamera.classicSticks', '1');
  localStorage.setItem('jamera.controllerGestures.classic', JSON.stringify({ create: {press: 'exura'} }));
  localStorage.setItem('jamera.controllerGestures.default', JSON.stringify({ create: {press: 'exori'} }));
  const old = { ...defaultGestures(true), create: {press: 'exura', hold: 'action:quick-chat'} };
  expect(loadGestures()).toEqual(old);
  expect(localStorage.getItem('jamera.classicSticks')).toBeNull();
  expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default.before')!)).toEqual({ create: {press: 'exori'} }); // Not in use, not deleted.
  expect(loadGestures()).toEqual(old); // From now on they are choices like any other.
});

it('takes them over at the next start when the storage was full, and keeps the first copy of the others', () => {
  localStorage.setItem('jamera.classicSticks', '1');
  localStorage.setItem('jamera.controllerGestures.classic', JSON.stringify({ create: {press: 'exura'} }));
  localStorage.setItem('jamera.controllerGestures.default', JSON.stringify({ create: {press: 'exori'} }));
  whileFull(() => true, () => expect(loadGestures().create.press).toBe('exura'));
  expect(localStorage.getItem('jamera.classicSticks')).toBe('1');
  expect(loadGestures().create.press).toBe('exura');
  localStorage.setItem('jamera.classicSticks', '1'); // The page was closed before this one went.
  expect(loadGestures().create.press).toBe('exura');
  expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default.before')!)).toEqual({ create: {press: 'exori'} });
});

it('changes nothing for a player who had it off', () => {
  localStorage.setItem('jamera.classicSticks', '0');
  localStorage.setItem('jamera.controllerGestures.classic', JSON.stringify({ create: {press: 'exura'} }));
  expect(loadGestures()).toEqual(defaultGestures(false));
});

it('keeps what was saved for a button it does not know', () => {
  const key = 'jamera.controllerGestures.default', old = { l1: { press: 'exura gran' }, l2: { press: 'say:Hi|Hello' } };
  // As the version before #987 saved it: with a hotkey on a tap of L1 and of L2.
  localStorage.setItem(key, JSON.stringify({ ...old, create: { press: 'exori' } }));
  const bindings = loadGestures();
  expect(bindings).not.toHaveProperty('l1');
  bindings.create.press = 'exura';
  saveGestures(bindings);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...old, create: { press: 'exura' } });
  saveGestures(loadGestures());
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...old, create: { press: 'exura' } });
});

it('saves over something that cannot be read', () => {
  for (const bad of ['{', '[1]', '"x"', 'null']) {
    localStorage.setItem('jamera.controllerGestures.default', bad);
    const bindings = loadGestures();
    bindings.r3.hold = 'exura';
    saveGestures(bindings);
    expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default')!)).toEqual({ r3: { hold: 'exura' } });
  }
});
