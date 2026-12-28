// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseHotkey } from '../lib/hotkey';
import { firstSpellsOf, spellsOf } from '../lib/net/createProtocol';
import type { Vocation } from '../lib/spells';

beforeEach(() => { localStorage.clear(); vi.resetModules(); });
afterEach(() => vi.unstubAllEnvs());

/** The game with one character; `level` can be changed, as in the game. */
async function play(level: number, version = '860-canary', id = 'main:Ann') {
  vi.stubEnv('VITE_CLIENT_VERSION', version);
  const { characterHotkeys } = await import('../lib/gamepad/characterHotkeys');
  const who = { id, level: () => level, people: () => ({ party: [], nearby: [], vip: [] }) };
  characterHotkeys.enter(who);
  return {
    keys: characterHotkeys,
    /** ✕, ○, □, △, R1, R2. */
    set: () => characterHotkeys.words.slice(0, 6),
    reach(to = level) { level = to; return characterHotkeys.level(to); },
    choose: (vocation: Vocation) => characterHotkeys.vocationHeard(vocation),
  };
}

it('has first spells that exist, can be cast then and belong to the vocation', () => {
  for (const version of ['860', '860-canary']) {
    const first = firstSpellsOf(version)!;
    for (const [vocation, spells] of Object.entries(first) as unknown as [Vocation, Record<string, string>][]) {
      for (const [kind, words] of Object.entries(spells)) {
        if (kind === 'drink') { expect(parseHotkey(words).item).toMatchObject({ how: 'self' }); continue; }
        const spell = spellsOf(version).find(one => one.words === words);
        expect(spell, version + ' ' + words).toBeDefined();
        expect(spell!.vocations).toContain(vocation);
        expect(spell!.level ?? 0).toBeLessThanOrEqual(vocation === 'none' ? 1 : 8);
        expect(spell!.group).toBe(kind === 'light' ? 'support' : kind);
      }
    }
  }
  expect(firstSpellsOf('760')).toBeNull();
});

it('gives a beginner the two spells it can cast: ✕ heals, □ attacks', async () => {
  const { reach, set, keys } = await play(1);
  expect(reach()).toBeNull();
  expect(set()).toEqual(['exura dis', '', 'exevo dis flam hur', '', '', '']);
  expect(keys.words).toHaveLength(24);
  expect(keys.words.slice(6)).toEqual(['action:loot-nearby', '', '', '', 'action:minimap-in', 'action:minimap-out', ...Array(12).fill('')]); // #956
});

it('keeps the zoom hotkeys empty when the player cleared them (#956)', async () => {
  const { reach, choose, keys } = await play(1);
  reach();
  keys.words[10] = keys.words[11] = '';
  keys.presets.save();
  reach(8);
  expect(choose('knight')).toBe('New hotkeys: Wound Cleansing, a potion, Lesser Front Sweep and Light.');
  expect(keys.words.slice(6)).toEqual(['action:loot-nearby', ...Array(17).fill('')]);
});

it('gives the spells of the vocation at level 8 and says which', async () => {
  const { reach, set, choose } = await play(1);
  reach();
  expect(reach(8)).toBeNull(); // Nobody is asked.
  expect(set()[0]).toBe('exura dis'); // Without a vocation it still works.
  expect(choose('knight')).toBe('New hotkeys: Wound Cleansing, a potion, Lesser Front Sweep and Light.');
  expect(set()).toEqual(['exura ico', 'item:self:266', 'exori infir min', 'utevo lux', '', '']);
  expect(choose('druid')).toBeNull(); // Once only.
});

it('keeps what the player chose or cleared, and follows a spell to another button', async () => {
  const { reach, set, choose, keys } = await play(1);
  reach();
  keys.words[0] = ''; // Cleared.
  keys.words[4] = 'exevo dis flam hur'; keys.words[2] = 'hello'; // Moved, and something of their own.
  keys.words[3] = 'exiva "Bob"';
  keys.presets.save();
  reach(8);
  expect(choose('paladin')).toBe('New hotkeys: a potion and Lesser Ethereal Spear.');
  expect(set()).toEqual(['', 'item:self:266', 'hello', 'exiva "Bob"', 'exori infir con', '']);
});

it('leaves the potion button alone when the player already chose something for it', async () => {
  const { reach, choose, set, keys } = await play(1);
  reach();
  keys.words[1] = 'item:use:4';
  keys.presets.save();
  reach(8);
  expect(choose('knight')).not.toContain('a potion');
  expect(set()[1]).toBe('item:use:4');
});

it('takes the spells that stop working out of every preset', async () => {
  const { reach, choose, keys } = await play(1);
  reach();
  keys.presets.add();
  reach(8); choose('monk');
  keys.presets.use(0);
  expect(keys.words.slice(0, 4)).toEqual(['exura infir', '', 'exori infir pug', '']);
});

it('waits for the vocation also after the next login', async () => {
  const first = await play(1);
  first.reach(); first.reach(8);
  vi.resetModules();
  const later = await play(9);
  expect(later.reach()).toBeNull();
  expect(later.set()[0]).toBe('exura dis');
  expect(later.choose('sorcerer')).toBe('New hotkeys: Magic Patch, a potion, Apprentice\'s Strike and Light.');
  vi.resetModules();
  const last = await play(11);
  expect(last.reach()).toBeNull();
  expect(last.set()).toEqual(['exura infir', 'item:self:268', 'exori min flam', 'utevo lux', '', '']);
});

it('asks the server for the vocation until there is one', async () => {
  const { reach, choose, keys } = await play(1);
  reach();
  expect(keys.vocationMissing()).toBe(true);
  choose('none');
  expect(keys.vocationMissing()).toBe(false);
  reach(8);
  expect(keys.vocationMissing()).toBe(true);
  choose('knight');
  expect(keys.vocationMissing()).toBe(false);
  keys.enter(null);
  expect(keys.vocationMissing()).toBe(false);
});

it('leaves hotkeys alone that were chosen before the first login', async () => {
  localStorage.setItem('otclient.controllerPresets', JSON.stringify({ active: 0, list: [{ name: 'Mine', words: ['my own', ...Array(23).fill('')], repeat: Array(24).fill(false) }] }));
  const { choose, set } = await play(20);
  expect(choose('knight')).toBeNull();
  expect(set()[0]).toBe('my own');
});

it('asks once in each session, so a wrong answer from before does not stay', async () => {
  const { choose, keys } = await play(20);
  choose('knight');
  expect(keys.vocationMissing()).toBe(false);
  keys.enter(keys.owner);
  expect(keys.vocationMissing()).toBe(true);
});

it('never asks where the spells do not belong to a vocation', async () => {
  const { keys } = await play(20, '760');
  expect(keys.vocationMissing()).toBe(false);
});

it('gives them at level 8 when the vocation is known before', async () => {
  const { reach, choose, set } = await play(1);
  reach();
  expect(choose('paladin')).toBeNull();
  expect(reach(8)).toBe('New hotkeys: Magic Patch, a potion, Lesser Ethereal Spear and Light.');
  expect(set()[0]).toBe('exura infir');
});

it('leaves a character alone that has hotkeys of its own', async () => {
  const words = ['exura', ...Array(23).fill('')];
  localStorage.setItem('otclient.controllerPresets:main:Ann', JSON.stringify({ active: 0, list: [{ name: 'Hunting', words, repeat: Array(24).fill(false) }] }));
  const { reach, choose, set } = await play(40);
  expect(reach()).toBeNull();
  expect(choose('knight')).toBeNull();
  expect(set()).toEqual(['exura', '', '', '', '', '']);
});

it('gives them to a character of level 8 or more that never had any', async () => {
  const { reach, choose, set } = await play(12);
  expect(reach()).toBeNull();
  choose('druid');
  expect(set()).toEqual(['exura infir', 'item:self:268', 'exori min flam', 'utevo lux', '', '']);
});

it('changes nothing on a server without such spells', async () => {
  const { reach, choose, set } = await play(1, '760');
  const before = set();
  expect([reach(), reach(8), choose('knight')]).toEqual([null, null, null]);
  expect(set()).toEqual(before);
});

it('takes what another tab saved, and does nothing when that one was first', async () => {
  const { reach, choose, set, keys } = await play(1);
  reach(); reach(8);
  const saved = () => JSON.parse(localStorage.getItem('otclient.controllerPresets:main:Ann')!);
  const other = saved();
  other.list[0].words[4] = 'hello';
  localStorage.setItem('otclient.controllerPresets:main:Ann', JSON.stringify(other));
  expect(choose('knight')).toMatch(/^New hotkeys/);
  expect(set()).toEqual(['exura ico', 'item:self:266', 'exori infir min', 'utevo lux', 'hello', '']);
  keys.enter(keys.owner);
  other.beginner = false;
  localStorage.setItem('otclient.controllerPresets:main:Ann', JSON.stringify(other));
  expect(choose('druid')).toBeNull();
  expect(saved().list[0].words[4]).toBe('hello');
});

it('happens once also where nothing can be saved', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
  const { choose, set, keys } = await play(8);
  choose('knight');
  expect(set()[0]).toBe('exura ico');
  keys.words[0] = 'my own';
  expect(choose('druid')).toBeNull();
  expect(set()[0]).toBe('my own');
  vi.unstubAllGlobals();
});

it('keeps two characters apart', async () => {
  const { reach, choose, set, keys } = await play(1);
  reach();
  const ann = keys.owner!;
  choose('knight');
  keys.enter({ ...ann, id: 'main:Bob', level: () => 8 });
  expect(keys.vocationMissing()).toBe(true); // Ann's vocation says nothing about Bob.
  choose('druid');
  keys.enter(ann);
  expect(set()[0]).toBe('exura dis');
});
