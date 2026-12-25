import { spells as listed } from './spells';
import type { SpellDef } from '../../../spells';

/**
 * `rateSpellCooldown` of the server: its spells are ready again this many times faster than their scripts say.
 * A server tells cooldowns only to protocols from 8.70 on, so the hotkeys count for themselves.
 * Too high only means a cast the server refuses; too low would hold back a heal that is ready.
 */
export const SPELL_COOLDOWN_RATE = 2;

export const spells: readonly SpellDef[] = listed.map(spell => ({ ...spell, cooldownMs: Math.floor(spell.cooldownMs / SPELL_COOLDOWN_RATE) }));
