// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { firstSpellsOf, spellsOf } from '../lib/net/createProtocol';
import type { Vocation } from '../lib/spells';

beforeEach(() => { localStorage.clear(); vi.resetModules(); });
afterEach(() => vi.unstubAllEnvs());

/** The game with one character; `level` can be changed, as in the game. */
async function play(level: number, version = '860-canary', id = 'main:Ann') {
  vi.stubEnv('VITE_CLIENT_VERSION', version);
  const { characterHotkeys } = await import('../lib/gamepad/characterHotkeys');
  const { saveVocation } = await import('../lib/gamepad/hotkeyOwner');
  const who = { id, level: () => level, people: () => ({ party: [], nearby: [], vip: [] }) };
  characterHotkeys.enter(who);
  return {
    keys: characterHotkeys,
    /** ✕, ○, □, △, R1, R2. */
    set: () => characterHotkeys.words.slice(0, 6),
    reach(to = level) { level = to; return characterHotkeys.level(to, 'Menu'); },
    choose(vocation: Vocation) { saveVocation(who, vocation); return characterHotkeys.vocationChosen(); },
  };
}

it('has first spells that exist, can be cast then and belong to the vocation', () => {
  for (const version of ['860', '860-canary']) {
    const first = firstSpellsOf(version)!;
    for (const [vocation, spells] of Object.entries(first) as unknown as [Vocation, Record<string, string>][]) {
      for (const [kind, words] of Object.entries(spells)) {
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
});

it('gives the spells of the vocation at level 8 and says which', async () => {
  const { reach, set, choose } = await play(1);
  reach();
  expect(reach(8)).toMatch(/^When you have a vocation, choose it in Menu → Hotkeys/);
  expect(set()[0]).toBe('exura dis'); // Without a vocation it still works.
  expect(choose('knight')).toBe('New hotkeys: Wound Cleansing, Lesser Front Sweep and Light.');
  expect(set()).toEqual(['exura ico', '', 'exori infir min', 'utevo lux', '', '']);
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
  expect(choose('paladin')).toBe('New hotkeys: Lesser Ethereal Spear.');
  expect(set()).toEqual(['', '', 'hello', 'exiva "Bob"', 'exori infir con', '']);
});

it('takes the spells that stop working out of every preset', async () => {
  const { reach, choose, keys } = await play(1);
  reach();
  keys.presets.add();
  reach(8); choose('monk');
  keys.presets.use(0);
  expect(keys.words.slice(0, 4)).toEqual(['exura infir', '', 'exori infir pug', '']);
});

it('waits for the vocation also after the next login, and then stops asking', async () => {
  const first = await play(1);
  first.reach(); first.reach(8);
  vi.resetModules();
  const later = await play(9);
  expect(later.reach()).toMatch(/choose it/);
  expect(later.reach(10)).toBeNull(); // Said once in a session.
  expect(later.choose('sorcerer')).toBe('New hotkeys: Magic Patch, Apprentice\'s Strike and Light.');
  vi.resetModules();
  const last = await play(11);
  expect(last.reach()).toBeNull();
  expect(last.set()).toEqual(['exura infir', '', 'exori min flam', 'utevo lux', '', '']);
});

it('leaves a character alone that has hotkeys of its own', async () => {
  localStorage.setItem('jamera.controllerSpells:main:Ann', JSON.stringify(['exura', ...Array(23).fill('')]));
  const { reach, choose, set } = await play(40);
  expect(reach()).toBeNull();
  expect(choose('knight')).toBeNull();
  expect(set()).toEqual(['exura', '', '', '', '', '']);
});

it('gives them to a character of level 8 or more that never had any', async () => {
  const { reach, choose, set } = await play(12);
  expect(reach()).toMatch(/choose it/);
  choose('druid');
  expect(set()).toEqual(['exura infir', '', 'exori min flam', 'utevo lux', '', '']);
});

it('changes nothing on a server without such spells', async () => {
  const { reach, choose, set } = await play(1, '760');
  const before = set();
  expect([reach(), reach(8), choose('knight')]).toEqual([null, null, null]);
  expect(set()).toEqual(before);
});
