// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { hasOwnBindings } from '../lib/gamepad/bindings';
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

const PRESETS = 'jamera.controllerPresets:main:me', OLD_WORDS = 'jamera.controllerSpells:main:me';
it('keeps the hotkeys in use when what was saved cannot be read', () => {
  const t = start();
  t.put(0, 'exori');
  for (const bad of ['{', '{"active":7,"list":[]}', '{"active":0,"list":[{"name":"A","words":["x"]}]}', '[]']) {
    localStorage.setItem(PRESETS, bad);
    const again = start();
    expect([again.presets.names(), again.words[0]]).toEqual([['Hunting'], 'exori']);
  }
});

it('loses only the preset that cannot be read', () => {
  const t = start();
  t.put(0, 'exori'); t.presets.add(); t.put(0, 'exura'); t.presets.add(); t.put(0, 'exana pox');
  const value = JSON.parse(localStorage.getItem(PRESETS)!);
  const damaged = (change: (copy: typeof value) => void) => {
    const copy = structuredClone(value); change(copy);
    localStorage.setItem(PRESETS, JSON.stringify(copy));
    const { presets, words } = start();
    return [presets.names(), presets.active, words[0]];
  };
  expect(damaged(copy => { copy.list[0] = null; })).toEqual([['Boss', 'Town'], 1, 'exana pox']);
  expect(damaged(copy => { copy.list[2].words = 'x'; })).toEqual([['Hunting', 'Boss', 'Town'], 2, 'exana pox']); // Its second copy.
  expect(damaged(copy => { copy.active = 9; })).toEqual([['Hunting', 'Boss', 'Town'], 0, 'exori']);
});

it('never puts the hotkeys of one preset under the name of another when the storage is full', () => {
  const t = start();
  t.put(0, 'exori'); t.presets.add(); t.put(0, 'exura');
  for (const full of [PRESETS, OLD_WORDS]) {
    const before = localStorage.getItem(PRESETS)!;
    const kept: Record<string, string> = Object.fromEntries(Object.keys(localStorage).map(name => [name, localStorage.getItem(name)!]));
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((name, value) => { if (name === full) throw new Error('full'); kept[name] = value; });
    t.presets.next();
    set.mockRestore();
    for (const [name, value] of Object.entries(kept)) localStorage.setItem(name, value);
    const again = start();
    expect(again.words[0]).toBe(again.presets.active === 0 ? 'exori' : 'exura');
    localStorage.setItem(PRESETS, before);
  }
});

it('keeps what another tab saved for the same character', () => {
  const here = start(), there = start();
  there.put(0, 'exori'); there.presets.add();
  here.presets.savedElsewhere('jamera.controllerPresets:main:other');
  expect(here.presets.names()).toEqual(['Hunting']);
  here.presets.savedElsewhere(PRESETS);
  here.put(1, 'exura');
  const after = start();
  expect([after.presets.names(), after.words[0], after.words[1]]).toEqual([['Hunting', 'Boss'], 'exori', 'exura']);
});

it('does not need the place where hotkeys were saved before', () => {
  const t = start();
  t.put(0, 'exori', true); t.put(1, 'action:next-preset');
  for (const old of ['{', JSON.stringify(Array(24).fill(''))]) {
    localStorage.setItem(OLD_WORDS, old); // Also an older version of the page, which does not know every action.
    localStorage.removeItem('jamera.controllerRepeat:main:me');
    const again = start();
    expect([again.words[0], again.words[1], again.repeat[0]]).toEqual(['exori', 'action:next-preset', true]);
  }
  localStorage.removeItem(OLD_WORDS);
  expect(hasOwnBindings('main:me')).toBe(true); // So a beginner with presets never gets the first two spells over them.
});

it('keeps the hotkeys a character had before presets, also when this device has presets without a character', () => {
  const device = start('');
  device.put(0, 'exura'); device.presets.add();
  localStorage.setItem(OLD_WORDS, JSON.stringify(['exori', ...Array(23).fill('')]));
  const t = start();
  expect([t.presets.names(), t.words[0]]).toEqual([['Hunting'], 'exori']);
});
