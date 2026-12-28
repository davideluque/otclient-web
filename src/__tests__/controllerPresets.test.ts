// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { createPresets, MAX_PRESETS } from '../lib/gamepad/presets';
import { whileFull } from './fullStorage';

beforeEach(() => localStorage.clear());
const start = (who = 'main:me') => {
  const presets = createPresets(), { words, repeat } = presets;
  presets.load(who);
  return { words, repeat, presets, put(slot: number, word: string, again = false) { words[slot] = word; repeat[slot] = again; presets.save(); } };
};

it('starts with the device presets until the character saves its own', () => {
  const device = start('');
  device.put(0, 'exori', true);
  const mine = start();
  expect([mine.words[0], mine.repeat[0]]).toEqual(['exori', true]);
  mine.put(0, 'exura');
  expect(start().words[0]).toBe('exura');
  expect(start('main:other').words[0]).toBe('exori');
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

const PRESETS = 'otclient.controllerPresets:main:me';
it('saves the hotkeys and repeats together in one record', () => {
  const t = start();
  t.put(0, 'exori', true);
  expect(localStorage.length).toBe(1);
  expect(JSON.parse(localStorage.getItem(PRESETS)!)).toEqual({
    active: 0, list: [{ name: 'Hunting', words: t.words, repeat: t.repeat }],
  });
});

it('starts with the defaults when no preset can be read', () => {
  for (const bad of ['{', '{"active":7,"list":[]}', '{"active":0,"list":[{"name":"A","words":["x"]}]}', '[]']) {
    localStorage.setItem(PRESETS, bad);
    const again = start();
    expect([again.presets.names(), again.words[0]]).toEqual([['Hunting'], 'exura']);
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
  expect(damaged(copy => { copy.list[2].words = 'x'; })).toEqual([['Hunting', 'Boss'], 0, 'exori']);
  expect(damaged(copy => { copy.list[2].repeat = 'yes'; })).toEqual([['Hunting', 'Boss', 'Town'], 2, 'exana pox']);
  expect(start().repeat).toEqual(Array(24).fill(false));
  expect(damaged(copy => { copy.active = 9; })).toEqual([['Hunting', 'Boss', 'Town'], 0, 'exori']);
});

it('never puts the hotkeys of one preset under the name of another when the storage is full', () => {
  const t = start();
  t.put(0, 'exori'); t.presets.add(); t.put(0, 'exura');
  whileFull(name => name === PRESETS, () => t.presets.next());
  expect([t.presets.active, t.words[0]]).toEqual([0, 'exori']);
  const again = start();
  expect([again.presets.active, again.words[0]]).toEqual([1, 'exura']);
  again.presets.next();
  expect(again.words[0]).toBe('exori');
});

it('keeps what another tab saved for the same character', () => {
  const here = start(), there = start();
  there.put(0, 'exori'); there.presets.add();
  here.presets.savedElsewhere('otclient.controllerPresets:main:other');
  expect(here.presets.names()).toEqual(['Hunting']);
  here.presets.savedElsewhere(PRESETS);
  here.put(1, 'exura');
  const after = start();
  expect([after.presets.names(), after.words[0], after.words[1]]).toEqual([['Hunting', 'Boss'], 'exori', 'exura']);
});
