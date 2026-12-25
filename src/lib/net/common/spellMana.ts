import type { SpellDef } from '../../spells';

/** Mana by words, for greying out what cannot be cast. Spells whose cost depends on the caster are left out. */
export const manaOf = (spells: readonly SpellDef[]): Readonly<Record<string, number>> =>
  Object.fromEntries(spells.flatMap(spell => spell.mana ? [[spell.words, spell.mana]] : []));
