// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { createPresets, MAX_PRESETS } from '../lib/gamepad/presets';

beforeEach(() => localStorage.clear());
const start = (who = 'main:me') => {
  const words: string[] = [], repeat: boolean[] = [], presets = createPresets(words, repeat);
  presets.load(who);
  return { words, repeat, presets, put(slot: number, word: string, again = false) { words[slot] = word; repeat[slot] = again; presets.save(); } };
};

it('takes over the hotkeys a player already had as the first preset (#966)', () => {
  localStorage.setItem('jamera.controllerSpells:main:me', JSON.stringify(['exori', ...Array(23).fill('')]));
  const t = start();
  expect(t.presets.names()).toEqual(['Hunting']);
  expect(t.words[0]).toBe('exori');
});

it('keeps each preset with its own hotkeys and repeats, also after a restart', () => {
  const t = start();
  t.put(0, 'exori', true);
  t.presets.add();
  expect(t.presets.names()).toEqual(['Hunting', 'Boss']);
  expect([t.words[0], t.repeat[0]]).toEqual(['exori', true]); // A copy to start with.
  t.put(0, 'exura');
  t.presets.next();
  expect([t.presets.active, t.words[0], t.repeat[0]]).toEqual([0, 'exori', true]);
  t.presets.next();
  const again = start();
  expect([again.presets.active, again.words[0], again.repeat[0]]).toEqual([1, 'exura', false]);
  again.presets.use(0);
  expect([again.words[0], again.repeat[0]]).toEqual(['exori', true]);
});

it('gives each character its own presets', () => {
  const t = start();
  t.presets.add();
  t.presets.load('main:other');
  expect(t.presets.names()).toEqual(['Hunting']);
  t.presets.load('main:me');
  expect(t.presets.names()).toEqual(['Hunting', 'Boss']);
});

it('has unique names, room for five, and never loses the last one', () => {
  const t = start();
  while (t.presets.add());
  expect(t.presets.names()).toHaveLength(MAX_PRESETS);
  expect(new Set(t.presets.names()).size).toBe(MAX_PRESETS);
  expect(t.presets.rename('  Boss ')).toBe(false);
  expect(t.presets.rename('   ')).toBe(false);
  expect(t.presets.rename('  Rat   cave ')).toBe(true);
  expect(t.presets.names()[4]).toBe('Rat cave');
  while (t.presets.remove());
  expect(t.presets.names()).toEqual(['Hunting']);
});

it('keeps the hotkeys in use when what was saved cannot be read', () => {
  const t = start();
  t.put(0, 'exori');
  for (const bad of ['{', '{"active":7,"list":[]}', '{"active":0,"list":[{"name":"A","words":["x"]}]}', '[]']) {
    localStorage.setItem('jamera.controllerPresets:main:me', bad);
    const again = start();
    expect([again.presets.names(), again.words[0]]).toEqual([['Hunting'], 'exori']);
  }
});
