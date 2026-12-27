// @vitest-environment happy-dom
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

it('every spell of every server has a picture', () => {
  readPaint();
  for (const version of ['761', '860']) for (const spell of spellsOf(version)) {
    expect(spellIconUrl(spell) ?? paintedSpellUrl(spell), spell.name).not.toBe('');
  }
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
