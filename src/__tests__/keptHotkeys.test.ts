// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { hasOwnBindings, loadBindings, loadLootButton, loadRepeatSlots, saveLootButton } from '../lib/gamepad/bindings';
import { defaultGestures } from '../lib/gamepad/gestures';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
import { keptHotkeys } from '../lib/gamepad/keptHotkeys';
import { createPresets, loadPresets, MAX_PRESETS } from '../lib/gamepad/presets';

afterEach(() => localStorage.clear());

/** A character with two presets, own buttons and another loot button. */
function chosen(who: string): void {
  const words: string[] = [], repeat: boolean[] = [], presets = createPresets(words, repeat);
  presets.load(who);
  words.fill('');
  words[0] = 'exura';
  words[7] = 'say:Größe|Hallo';
  repeat[7] = true;
  presets.add();
  presets.rename('Bösse');
  words[0] = 'exura gran';
  presets.save();
  const gestures = defaultGestures();
  gestures.r3.hold = 'exura';
  saveGestures(gestures, who);
  saveLootButton('r3', who);
}
const all = (who: string) => ({ presets: loadPresets(who), words: loadBindings(who), repeat: loadRepeatSlots(who), gestures: loadGestures(who), loot: loadLootButton(who) });

it('brings everything to another device', () => {
  chosen('me');
  const before = all('me'), parts = keptHotkeys('me', () => {}).read();
  expect(before.words[7]).toBe('say:Größe|Hallo');
  expect(before.presets.list.map(({ name }) => name)).toEqual(['Hunting', 'Bösse']);
  localStorage.clear();
  const written = vi.fn(), other = keptHotkeys('me', written);
  other.write(parts);
  expect(all('me')).toEqual(before);
  expect(written).toHaveBeenCalledOnce();
  expect(other.read()).toEqual(parts);
  expect(Object.values(parts).join('')).toMatch(/^[ -~]*$/);
});

it('says nothing for a character that chose nothing', () => {
  expect(new Set(Object.values(keptHotkeys('new', () => {}).read()))).toEqual(new Set(['']));
  expect(Object.keys(keptHotkeys('new', () => {}).read())).toHaveLength(MAX_PRESETS + 1);
});

it('keeps the buttons of one character away from the next', () => {
  chosen('me');
  expect(loadGestures('other')).toEqual(defaultGestures());
  expect(hasOwnBindings('other')).toBe(false);
});

it('keeps what it has when the server\'s texts cannot be read', () => {
  chosen('me');
  const before = all('me'), kept = keptHotkeys('me', () => {});
  for (const bad of ['', '{', 'null', '[1]', '7', '{"words":3}', '{"name":"x","words":[],"repeat":4}'])
    kept.write({ hotkeys: bad, ...Object.fromEntries(Array.from({ length: MAX_PRESETS }, (_, i) => ['preset' + (i + 1), bad])) });
  expect(all('me')).toEqual(before);
});

it('removes a preset that was removed on the other device', () => {
  chosen('me');
  const kept = keptHotkeys('me', () => {});
  kept.write({ ...kept.read(), preset2: '' });
  expect(loadPresets('me')).toMatchObject({ active: 0, list: [{ name: 'Hunting' }] });
});

it('counts another loot button alone as a choice', async () => {
  const { characterHotkeys } = await import('../lib/gamepad/characterHotkeys');
  characterHotkeys.enter({ id: 'me', level: () => 20, people: () => ({ party: [], nearby: [], vip: [] }) });
  saveLootButton('r3', 'me');
  characterHotkeys.presets.save(); // As the Hotkeys page does.
  expect(keptHotkeys('me', () => {}).read().hotkeys).toContain('"loot":"r3"');
});

it('remembers on every device that a beginner still gets the first spells', () => {
  const words: string[] = [], presets = createPresets(words, []);
  presets.load('me');
  presets.begin();
  const parts = keptHotkeys('me', () => {}).read();
  localStorage.clear();
  keptHotkeys('me', () => {}).write(parts);
  expect(loadPresets('me').beginner).toBe(true);
});
