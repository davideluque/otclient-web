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

it.each([[false, 'default'], [true, 'classic']])('keeps what was saved for a button it does not know (classic sticks: %s)', (classic, name) => {
  const key = 'jamera.controllerGestures.' + name, old = { l1: { press: 'exura gran' }, l2: { press: 'say:Hi|Hello' } };
  // As the version before #987 saved it: with a hotkey on a tap of L1 and of L2.
  localStorage.setItem(key, JSON.stringify({ ...old, create: { press: 'exori' } }));
  const bindings = loadGestures(classic);
  expect(bindings).not.toHaveProperty('l1');
  bindings.create.press = 'exura';
  saveGestures(classic, bindings);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...old, create: { press: 'exura' } });
  saveGestures(classic, loadGestures(classic));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...old, create: { press: 'exura' } });
});

it('saves over something that cannot be read', () => {
  for (const bad of ['{', '[1]', '"x"', 'null']) {
    localStorage.setItem('jamera.controllerGestures.default', bad);
    const bindings = loadGestures(false);
    bindings.r3.hold = 'exura';
    saveGestures(false, bindings);
    expect(JSON.parse(localStorage.getItem('jamera.controllerGestures.default')!)).toEqual({ r3: { hold: 'exura' } });
  }
});
