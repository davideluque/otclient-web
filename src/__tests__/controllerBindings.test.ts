// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createPresets } from '../lib/gamepad/presets';
import { defaultGestures } from '../lib/gamepad/gestures';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
import { createControllerHUD } from '../lib/gamepad/hud';
afterEach(() => localStorage.clear());
it('has 24 independent slots', () => {
  const presets = createPresets(), { words } = presets;
  expect(words).toHaveLength(24);
  expect(words.slice(0,3)).toEqual(['exura','exura vita','utevo lux']);
  words[23] = 'exori';
  presets.save();
  expect(createPresets().words[23]).toBe('exori');
});

it('leaves spells that need a spoken argument out of controller slots', () => {
  const saved = Array<string>(24).fill('');
  saved[4] = 'exura sio'; saved[5] = 'exani hur'; saved[6] = 'exura';
  localStorage.setItem('otclient.controllerPresets', JSON.stringify({ active: 0, list: [{ name: 'Hunting', words: saved, repeat: Array(24).fill(false) }] }));
  const words = createPresets().words;
  expect(words).toHaveLength(24);
  expect(words.slice(4,7)).toEqual(['','','exura']);
});

it('displays the registry artwork and shared cooldown, then clears an empty layer', () => {
  const hud = createControllerHUD();
  const bindings = createPresets().words;
  hud.update(0, bindings, () => 20, 10);
  const slot = () => hud.el.querySelector<HTMLElement>('ul.on li')!;
  const first = slot();
  expect(first.querySelector('img')?.alt).toBe('Light Healing');
  expect(first.dataset.cooling).toBe('true');
  hud.update(0, bindings, () => 20, 21);
  expect(first.dataset.cooling).toBe('false');
  hud.update(2, bindings, () => 0, 21);
  expect(slot().querySelector('img')).toBeNull();
  expect(slot().textContent).toContain('—');
  hud.destroy();
});

it('preserves known assignments alongside an unknown action', () => {
  const presets = createPresets(), values = presets.words.fill('');
  values[5] = 'exori';
  values[11] = 'action:retired-test-action';
  presets.save();
  const again = createPresets(), loaded = again.words;
  expect(loaded[5]).toBe('exori');
  expect(loaded[11]).toBe('');
  loaded[2] = 'exura';
  again.save();
  expect(createPresets().words[5]).toBe('exori');
});

it('has the quick phrases on a held Create, and round-trips a saved assignment', () => {
  expect(createPresets().words).not.toContain('action:quick-chat');
  expect(defaultGestures().create).toEqual({press:'action:chat', hold:'action:quick-chat'});
  const presets = createPresets(), values = presets.words;
  values[9] = 'action:quick-chat';
  presets.save();
  expect(createPresets().words).toEqual(values);
  const gestures = loadGestures();
  gestures.touchpad.press = 'action:quick-chat';
  saveGestures(gestures);
  expect(loadGestures().touchpad.press).toBe('action:quick-chat');
});
