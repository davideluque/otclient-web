import type { FirstSpells, Vocation } from '../../spells';

/**
 * The first hotkeys of a character (#965): what it can cast at level 1 without a vocation, and at level 8 with one,
 * without learning anything. Magic Patch heals as much as Light Healing at level 8, for less than a third of the mana.
 * The potion fills what the vocation runs out of first.
 */
const HEALTH_POTION = 'item:self:266', MANA_POTION = 'item:self:268';
export const firstSpells: Readonly<Record<Vocation, FirstSpells>> = {
  none: { healing: 'exura dis', attack: 'exevo dis flam hur' },
  knight: { healing: 'exura ico', attack: 'exori infir min', light: 'utevo lux', drink: HEALTH_POTION },
  paladin: { healing: 'exura infir', attack: 'exori infir con', light: 'utevo lux', drink: HEALTH_POTION },
  monk: { healing: 'exura infir', attack: 'exori infir pug', light: 'utevo lux', drink: HEALTH_POTION },
  druid: { healing: 'exura infir', attack: 'exori min flam', light: 'utevo lux', drink: MANA_POTION },
  sorcerer: { healing: 'exura infir', attack: 'exori min flam', light: 'utevo lux', drink: MANA_POTION },
};
