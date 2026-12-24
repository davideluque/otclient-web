import type { TextMessageKind } from './types';

/**
 * Who hurt the player, from the server's own damage line, or null when it names
 * nobody. 7.6 (Player::drainHealth) and 8.60 (Game::combatChangeHealth) write
 * the same sentence, one after and one before the new health. A poison or fire
 * tick also names whoever caused it, however far away that creature is by now.
 */
const HIT = /^You lose \S+ hitpoints? due to an? (?:critical )?attack by (.+?)\.(?: \(.*\))?$/;

/** A line about somebody losing health or mana. The number over the creature says the same. */
const LOSS = /^(?:You lose|.+ loses) \S+ (?:hitpoints?|mana)\b/;

export function isDamageLine(messageClass: TextMessageKind, text: string): boolean {
  return (messageClass === 'eventDefault' || messageClass === 'statusDefault') && LOSS.test(text);
}

export function damageAttacker(messageClass: TextMessageKind, text: string): string | null {
  if (messageClass !== 'eventDefault' && messageClass !== 'statusDefault') return null;
  return HIT.exec(text)?.[1] ?? null;
}

/** Does the server's description mean the creature of this name? Only monsters get an article: "a snake", but "Trinity". */
export function describesCreature(description: string, name: string, monster: boolean): boolean {
  const wanted = name.toLowerCase();
  const said = description.toLowerCase();
  return said === wanted || monster && said.replace(/^(?:an?|the) /, '') === wanted;
}
