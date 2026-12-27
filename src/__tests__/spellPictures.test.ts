// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { drawHotkey } from '../lib/gamepad/hotkeyArt';
import { paintedSpellUrl } from '../lib/gamepad/spellPictures';
import { spellsOf } from '../lib/net/createProtocol';
import { spellIconUrl } from '../lib/spells';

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
  const all = ['exori frigo', 'exori tera', 'exori mort', 'exori san', 'exori con', 'exori pug', 'exori gran frigo', 'exori max frigo', 'exevo frigo hur', 'exevo gran mas frigo'].map(url);
  expect(new Set(all).size).toBe(all.length);
});

it('uses no letters of the system for a spell or for own words', () => {
  readPaint();
  const art = document.createElement('span');
  for (const binding of ['exori sonu', 'say:hi|Hello there']) {
    drawHotkey(art, binding);
    expect(art.querySelector('.glyph'), binding).toBeNull();
  }
});
