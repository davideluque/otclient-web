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
  expect(JSON.parse(localStorage.getItem('otclient.controllerGestures.default')!)).toEqual({
    r3:{hold:'exura'}, l3:{press:''},
  });
  expect(loadGestures()).toEqual(bindings);
});

it('ignores unknown buttons and invalid assignments while keeping valid ones', () => {
  localStorage.setItem('otclient.controllerGestures.default', JSON.stringify({
    unknown: { press: 'exura' }, create: { press: 'exori', hold: 3 }, r3: { press: 'action:unknown' },
  }));
  const bindings = loadGestures();
  expect(bindings).toEqual({ ...defaultGestures(), create: { press: 'exori', hold: 'action:quick-chat' } });
});

it('keeps unsaved gestures in memory when storage is full', () => {
  const bindings = loadGestures();
  bindings.r3.hold = 'exura';
  whileFull(() => true, () => saveGestures(bindings));
  expect(bindings.r3.hold).toBe('exura');
  expect(loadGestures()).toEqual(defaultGestures());
});

it('saves over something that cannot be read', () => {
  for (const bad of ['{', '[1]', '"x"', 'null']) {
    localStorage.setItem('otclient.controllerGestures.default', bad);
    const bindings = loadGestures();
    bindings.r3.hold = 'exura';
    saveGestures(bindings);
    expect(JSON.parse(localStorage.getItem('otclient.controllerGestures.default')!)).toEqual({ r3: { hold: 'exura' } });
  }
});
