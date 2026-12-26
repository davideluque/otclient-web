// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SLOTS, loadSpellSlots, savedSpellSlots, spellIconUrl, spellSlug, spellSymbol } from '../lib/spells';
import { spellsOf } from '../lib/net/createProtocol';

const JAMERA = spellsOf('761');
const spellByWords = (words: string) => JAMERA.find(spell => spell.words === words);

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

describe('spell registry + slot persistence', () => {
  it('covers the full server spell list with unique words', () => {
    // 38 instants + 34 conjures from jameraServer76's spells.xml.
    expect(JAMERA.length).toBe(72);
    expect(new Set(JAMERA.map((s) => s.words)).size).toBe(JAMERA.length);
    expect(new Set(JAMERA.map((s) => spellSlug(s.name))).size).toBe(JAMERA.length);
    for (const s of JAMERA) {
      expect(s.words.length).toBeGreaterThan(2);
      expect(s.name.length).toBeGreaterThan(2);
      expect(spellSymbol(s).length).toBeGreaterThan(0);
      expect(s.cooldownMs).toBeGreaterThan(0);
    }
    expect(spellByWords('exura')?.name).toBe('Light Healing');
    // Words must match THIS server: its Energy Wave is exevo mort hur,
    // and exevo vis hur does not exist in its spells.xml.
    expect(spellByWords('exevo mort hur')?.name).toBe('Energy Wave');
    expect(spellByWords('exevo vis hur')).toBeUndefined();
  });

  it('maps icon urls to the downloaded library assets', () => {
    const exura = spellByWords('exura')!;
    expect(spellIconUrl(exura)).toBe('/assets/spells/lighthealing.png');
    // Custom server spell with no tibia.com image → emoji fallback.
    const custom = spellByWords('exori sonu')!;
    expect(spellIconUrl(custom)).toBeNull();
  });

  it('reads the old touch spells and falls back to defaults on garbage', () => {
    expect(savedSpellSlots()).toBeNull();
    localStorage.setItem('jamera.spellSlots', JSON.stringify(['exori', 'utani hur', 'utamo vita']));
    expect(loadSpellSlots()).toEqual(['exori', 'utani hur', 'utamo vita']);
    localStorage.setItem('jamera.spellSlots', '["not a spell","x","y"]');
    expect(loadSpellSlots()).toEqual([...DEFAULT_SLOTS]);
    localStorage.setItem('jamera.spellSlots', '{broken');
    expect(loadSpellSlots()).toEqual([...DEFAULT_SLOTS]);
  });
});
