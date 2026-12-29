// @vitest-environment happy-dom
import { readdirSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { drawHotkey } from '../lib/gamepad/hotkeyArt';
import { paintedSpellUrl } from '../lib/gamepad/spellPictures';
import { spellsOf } from '../lib/net/createProtocol';
import { spellIconUrl, type SpellDef } from '../lib/spells';

afterEach(() => vi.restoreAllMocks());

/** What was painted, as the "URL" of the picture. */
function readPaint(): void {
  let inks = '';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    inks = '';
    return { set fillStyle(color: string) { inks += color; }, fillRect() {} };
  }) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => inks);
}

it.each(['decoded', 'failed', 'moved'])('waits for the new hotkey picture before swapping (%s)', async state => {
  const art = document.body.appendChild(document.createElement('span'));
  const other = document.body.appendChild(document.createElement('span'));
  let finish!: () => void;
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() =>
    new Promise<void>((resolve, reject) => { finish = state === 'failed' ? () => reject(new Error()) : resolve; }));
  try {
    drawHotkey(art, 'action:chase');
    const before = art.querySelector('img')!;
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    expect(decode).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(decode).toHaveBeenCalledOnce();
    expect(art.querySelector('img')).toBe(before);
    if (state === 'moved') other.append(before);
    finish();
    await Promise.resolve();
    if (state === 'moved') {
      expect(other.firstChild).toBe(before);
      expect(art.firstChild).toBeNull();
      return;
    }
    const after = art.querySelector('img')!;
    expect(after).not.toBe(before);
    expect(after.src).toBe(before.src);
    expect(after.alt).toBe(before.alt);
  } finally {
    art.remove();
    other.remove();
  }
});

it('every spell of every server has a picture', () => {
  readPaint();
  for (const version of ['761', '860']) for (const spell of spellsOf(version)) {
    expect(spellIconUrl(spell) ?? paintedSpellUrl(spell), spell.name).not.toBe('');
  }
});

/** A spell that is new in a list shows up here until it has a painted picture (docs/spell-pictures.md). */
it('these spells have no painted picture, all others do', () => {
  const missing = (version: string) => spellsOf(version).filter(spell => !spellIconUrl(spell)).map(spell => spell.name);
  expect(missing('761')).toEqual(['Berserk Paladin', 'Poison Storm', 'Undead Legion']);
  expect(missing('860')).toEqual(['Shield Bash', 'Shield Slam', 'Ethereal Barrage', 'Divine Barrage', 'Forked Thorns', 'Forked Glacier', 'Death Echo',
    'Thousand Fist Blows', 'Master of Flames', 'Master of Decay', 'Master of Thunder', 'Elemental Synthesis', 'Divine Defiance', 'Shared Conservation',
    'Aura of Exposed Weakness', 'Aura of Sapped Strength']);
  expect(missing('860-canary')).toEqual([]);
});

it('the painted pictures are the files in the folder, each used by a spell', () => {
  const used = ['761', '860', '860-canary'].flatMap(version => spellsOf(version).map(spellIconUrl)).filter(url => url !== null);
  expect([...new Set(used)].sort()).toEqual(readdirSync('public/assets/spells').map(file => '/assets/spells/' + file).sort());
});

it('finds the picture by the name, by the name of the rune, and by the words where a server has another name', () => {
  const file = (version: string, words: string) => spellIconUrl(spellsOf(version).find(spell => spell.words === words)!);
  expect(file('761', 'adori flam')).toBe('/assets/spells/fireballrune.webp');
  expect(file('761', 'exana pox')).toBe('/assets/spells/curepoison.webp');
  expect(file('761', 'exevo mort hur')).toBe('/assets/spells/energywave.webp');
  expect(file('860', 'utevo gran res eq')).toBe('/assets/spells/summonknightfamiliar.webp');
  expect(file('860-canary', 'exori min flam')).toBe('/assets/spells/apprenticesstrike.webp');
});

it('paints what the words say: the element, and whether it hits one, a wave or an area', () => {
  readPaint();
  const url = (words: string) => paintedSpellUrl({ words, name: words, group: 'attack', cooldownMs: 0 });
  const all = ['exori frigo', 'exori tera', 'exori mort', 'exori san', 'exori con', 'exori pug', 'exori gran frigo', 'exori max frigo', 'exevo frigo hur', 'exevo mas frigo', 'exevo gran mas frigo', 'exevo gran frigo hur', 'exevo infir frigo hur'].map(url);
  expect(new Set(all).size).toBe(all.length);
});

it('tells runes, healing and masteries apart', () => {
  readPaint();
  const url = (group: SpellDef['group']) => (words: string) => paintedSpellUrl({ words, name: words, group, cooldownMs: 0 });
  const runes = ['adori flam', 'adori mas flam', 'adori gran flam', 'adevo grav flam', 'adevo mas flam', 'adevo mas grav flam'].map(url('conjure'));
  expect(new Set(runes).size).toBe(runes.length);
  const healing = ['exura infir ico', 'exura gran ico', 'exura med ico', 'exura san', 'exura gran san', 'exura gran sio', 'utura', 'utura gran'].map(url('healing'));
  expect(new Set(healing).size).toBe(healing.length);
  const masteries = ['uteta flam', 'uteta mort', 'uteta vis', 'uteta san'].map(url('support'));
  expect(new Set(masteries).size).toBe(masteries.length);
});

it('tries again when the browser could not paint', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const spell = { words: 'exori novum', name: 'New', group: 'attack' as const, cooldownMs: 0 };
  expect(paintedSpellUrl(spell)).toBe('');
  vi.restoreAllMocks();
  readPaint();
  expect(paintedSpellUrl(spell)).not.toBe('');
});

it('uses no letters of the system for a spell or for own words', () => {
  readPaint();
  const art = document.createElement('span');
  for (const binding of ['exori sonu', 'say:hi|Hello there']) {
    drawHotkey(art, binding);
    expect(art.querySelector('.glyph'), binding).toBeNull();
  }
});
