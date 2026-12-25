import { expect, it } from 'vitest';
import { readSpell, readSpells, spellFile } from '../../scripts/lib/spellScripts';
import { spellsOf } from '../lib/net/createProtocol';
import { PROFILE_INFO } from '../lib/net/profiles';

const script = (...lines: string[]): string => lines.map(line => `spell:${line}`).join('\n');

it('reads words, level, mana, vocations and the player a spell asks for', () => {
  const text = script('name("Test Friend")', 'words("exura test")', 'group("healing")', 'vocation("druid;true", "elder druid;true")',
    'cooldown(2 * 1000) -- two seconds', 'level(18)', 'mana(120)', 'hasParams(true)', 'hasPlayerNameParam(true)');
  expect(readSpell({ path: 'healing/test.lua', text })).toEqual({
    words: 'exura test', name: 'Test Friend', group: 'healing', cooldownMs: 2000, level: 18, mana: 120, vocations: ['druid'], parameter: 'player name',
  });
});

it('follows a local number, and leaves out what depends on the caster', () => {
  const text = 'local cooldown = 60000 -- ms\n' + script('name("Slow")', 'words("utura test")', 'cooldown(cooldown)', 'mana(baseMana)');
  expect(readSpell({ path: 'healing/slow.lua', text })).toEqual({ words: 'utura test', name: 'Slow', group: 'support', cooldownMs: 60000 });
});

it('knows strikes, waves and summons', () => {
  const read = (path: string, ...lines: string[]) => readSpell({ path, text: script('name("Test")', ...lines) });
  expect(read('attack/a.lua', 'words("a b")', 'group("attack")', 'needCasterTargetOrDirection(true)')).toMatchObject({ facing: true, strike: true });
  const wave = read('attack/b.lua', 'words("a c")', 'group("attack")', 'needDirection(true)');
  expect(wave).toMatchObject({ facing: true });
  expect(wave).not.toHaveProperty('strike');
  expect(read('familiar/c.lua', 'words("a d")', 'group("support")')).toMatchObject({ group: 'conjure' });
});

it('faces a house door without treating it as a strike', () => {
  const text = script('name("House Door List")', 'words("aleta grav")', 'group("support")', 'needCasterTargetOrDirection(true)');
  const door = readSpell({ path: 'support/door.lua', text });
  for (const spell of [door, ...['860', '860-canary'].map(id => spellsOf(id).find(s => s.words === 'aleta grav'))]) {
    expect(spell).toMatchObject({ group: 'support', facing: true });
    expect(spell).not.toHaveProperty('strike');
  }
});

it('skips what no player can say, and keeps every spell once', () => {
  const one = { path: 'attack/one.lua', text: script('name("One")', 'words("one")', 'group("attack")') };
  const skipped = [
    { path: 'attack/hidden.lua', text: script('name("Hidden")', 'words("###9700")') },
    { path: 'spells_monsters/x.lua', text: script('name("Monster")', 'words("monster")') },
    { path: '#example.lua', text: script('name("Example")', 'words("example")') },
    { path: 'runes/r.lua', text: script('name("Rune")', 'runeId(1)') },
  ];
  expect(readSpells([one, ...skipped, one]).map(spell => spell.words)).toEqual(['one']);
});

it('writes a file with one line per spell', () => {
  const text = spellFile([{ words: 'a', name: "Druid's", group: 'attack', cooldownMs: 1, vocations: ['druid'], facing: true }], 'a server', '../../');
  expect(text).toContain("  { words: 'a', name: 'Druid\\'s', group: 'attack', cooldownMs: 1, vocations: ['druid'], facing: true },\n");
});

it('gives every profile a list without doubles', () => {
  for (const version of Object.keys(PROFILE_INFO)) {
    const words = spellsOf(version).map(spell => spell.words);
    expect(words.length, version).toBeGreaterThan(50);
    expect(new Set(words).size, version).toBe(words.length);
  }
  expect(spellsOf('860').find(spell => spell.words === 'exura sio')).toMatchObject({ level: 18, mana: 120, vocations: ['druid'], parameter: 'player name' });
});
