import type { WorldCreature } from '../GameWorld';
import { protectedBySafety } from './strikeSafety';

/**
 * What it takes to attack somebody (#946): one press; holding the button, which turns secure mode off for this
 * fight; or it cannot be done from here. Every list, menu and button asks this one rule.
 */
export type AttackNeeds = 'press' | 'hold' | 'never';

export function attackNeeds(creature: Pick<WorldCreature, 'skull' | 'shield' | 'guildmate'>, kind: 'player' | 'monster' | 'npc',
  /** The player's own choice of secure mode, also while it is off for a fight. */
  secure: boolean): AttackNeeds {
  if (kind !== 'player') return kind === 'monster' ? 'press' : 'never';
  const { shield, guildmate } = creature;
  if (shield === 'Member' || shield === 'Leader' || guildmate) return 'never';
  // With secure mode on the server still lets me hit back: somebody who attacked me has a skull in my eyes.
  return secure && protectedBySafety(creature) ? 'hold' : 'press';
}

export const SECURE_OFF_TEXT = 'Secure mode is off for this fight';
export const SECURE_HOLDS_TEXT = 'Turn off Secure mode in the Settings to attack a player.';
export const NOT_YOUR_OWN_TEXT = 'You do not attack your own party or guild.';

const TOLD = 'jamera.toldAboutSkull';
/** What a short press says. It speaks of the skull until the player has held once. */
export function holdText(): string {
  let told = false;
  try { told = localStorage.getItem(TOLD) === '1'; } catch { /* Say it again. */ }
  return told ? 'Hold to attack' : 'Hold to attack. You can get a skull.';
}
export function toldAboutSkull(): void {
  try { localStorage.setItem(TOLD, '1'); } catch { /* Said again next time. */ }
}
