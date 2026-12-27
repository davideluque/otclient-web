// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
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

it('saves over something that cannot be read', () => {
  for (const bad of ['{', '[1]', '"x"', 'null']) {
    localStorage.setItem('jamera.controllerGestures.default', bad);
    const bindings = loadGestures();
    bindings.r3.hold = 'exura';
    saveGestures(bindings);
    expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default')!)).toEqual({ r3: { hold: 'exura' } });
  }
});
