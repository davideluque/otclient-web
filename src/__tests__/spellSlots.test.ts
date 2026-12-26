// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { spellIconUrl, spellSlug, spellSymbol } from '../lib/spells';
import { spellsOf } from '../lib/net/createProtocol';

const JAMERA = spellsOf('761');
const spellByWords = (words: string) => JAMERA.find(spell => spell.words === words);

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

describe('spell registry', () => {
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
});
