import type { FirstSpells, Vocation } from '../../spells';

/**
 * The first hotkeys of a character (#965): what it can cast at level 1 without a vocation, and at level 8 with one,
 * without learning anything. Magic Patch heals as much as Light Healing at level 8, for less than a third of the mana.
 */
export const firstSpells: Readonly<Record<Vocation, FirstSpells>> = {
  none: { healing: 'exura dis', attack: 'exevo dis flam hur' },
  knight: { healing: 'exura ico', attack: 'exori infir min', light: 'utevo lux' },
  paladin: { healing: 'exura infir', attack: 'exori infir con', light: 'utevo lux' },
  monk: { healing: 'exura infir', attack: 'exori infir pug', light: 'utevo lux' },
  druid: { healing: 'exura infir', attack: 'exori min flam', light: 'utevo lux' },
  sorcerer: { healing: 'exura infir', attack: 'exori min flam', light: 'utevo lux' },
};
