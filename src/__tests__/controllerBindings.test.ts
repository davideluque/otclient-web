// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { loadBindings, saveBindings } from '../lib/gamepad/bindings';
import { defaultGestures } from '../lib/gamepad/gestures';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
import { createControllerHUD } from '../lib/gamepad/hud';
const saveSpellSlots = (slots: string[]) => localStorage.setItem('jamera.spellSlots', JSON.stringify(slots));
afterEach(() => localStorage.clear());
it('seeds 24 independent slots from the current touch layout', () => {
  saveSpellSlots(['utani hur','exura','exura gran']);
  const words = loadBindings();
  expect(words).toHaveLength(24);
  expect(words.slice(0,3)).toEqual(['utani hur','exura','exura gran']);
  words[23] = 'exori';
  saveBindings(words);
  expect(loadBindings()[23]).toBe('exori');
  expect(JSON.parse(localStorage.getItem('jamera.spellSlots')!)).toHaveLength(3);
});

it('leaves spells that need a spoken argument out of controller slots', () => {
  saveSpellSlots(['exura sio','exura','exiva']);
  expect(loadBindings().slice(0,3)).toEqual(['','exura','']);
  const saved = Array<string>(24).fill('');
  saved[5] = 'exani hur'; saved[6] = 'exura';
  localStorage.setItem('jamera.controllerSpells', JSON.stringify(saved));
  const words = loadBindings();
  expect(words).toHaveLength(24);
  expect(words.slice(5,7)).toEqual(['','exura']);
});

it('displays the registry artwork and shared cooldown, then clears an empty layer', () => {
  const hud = createControllerHUD();
  const bindings = loadBindings();
  hud.update(0, bindings, () => 20, 10);
  const slot = () => hud.el.querySelector<HTMLElement>('ul.on li')!;
  const first = slot();
  expect(first.querySelector('img')?.alt).toBe('Light Healing');
  expect(first.dataset.cooling).toBe('true');
  hud.update(0, bindings, () => 20, 21);
  expect(first.dataset.cooling).toBe('false');
  hud.update(1, bindings, () => 0, 21);
  expect(slot().querySelector('img')).toBeNull();
  expect(slot().textContent).toContain('—');
  // An empty set says where to fill it (#695).
  expect(hud.el.querySelector<HTMLElement>('.controller-hud-empty')!.hidden).toBe(false);
  hud.destroy();
});

it('preserves known assignments when another version saved a retired slot action', () => {
  const values = Array<string>(24).fill('');
  values[5] = 'exori';
  values[11] = 'action:retired-test-action';
  saveBindings(values);
  const loaded = loadBindings();
  expect(loaded[5]).toBe('exori');
  expect(loaded[11]).toBe('');
  loaded[2] = 'exura';
  saveBindings(loaded);
  expect(loadBindings()[5]).toBe('exori');
});

it('has the quick phrases on a held Create, and round-trips a saved assignment', () => {
  expect(loadBindings()).not.toContain('action:quick-chat');
  for (const classic of [false, true]) expect(defaultGestures(classic).create).toEqual({press:'action:chat', hold:'action:quick-chat'});
  const values = loadBindings();
  values[9] = 'action:quick-chat';
  saveBindings(values);
  expect(loadBindings()).toEqual(values);
  const gestures = loadGestures();
  gestures.touchpad.press = 'action:quick-chat';
  saveGestures(gestures);
  expect(loadGestures().touchpad.press).toBe('action:quick-chat');
});
