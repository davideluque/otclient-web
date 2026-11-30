// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { loadGestures, saveGestures, setClassicSticks, getClassicSticks } from '../lib/gamepad/gesturePreferences';
afterEach(() => localStorage.clear());

it('preserves separate custom layouts and only persists edges a player changed', () => {
  const bindings = loadGestures(false);
  bindings.r3.hold = 'exura';
  bindings.l3.press = '';
  saveGestures(false, bindings);
  expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default')!)).toEqual({
    r3:{hold:'exura'}, l3:{press:''},
  });
  expect(loadGestures(false)).toEqual(bindings);
  setClassicSticks(true);
  expect(getClassicSticks()).toBe(true);
  expect(loadGestures(true).r3).toEqual({press:'action:next',hold:''});
  setClassicSticks(false);
  expect(loadGestures(false).r3.hold).toBe('exura');
});
