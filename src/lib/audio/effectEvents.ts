import { spellByWords } from '../spells';
import type { Effect } from './effects';

interface Stats { health: number; maxHealth: number; level: number; capacity: number }

/** Life that comes back by itself is a few points at a time; more than this is healing. */
const HEALED = .04;

/** Turns what the server says about the player into sounds. */
export function createEffectEvents(play: (name: Effect) => void) {
  let seen: Stats | null = null;
  return {
    stats({ health, maxHealth, level, capacity }: Stats): void {
      const was = seen;
      seen = { health, maxHealth, level, capacity };
      if (!was) return;
      if (level > was.level) { play('levelUp'); return; }
      if (health < was.health) play('hurt');
      else if (maxHealth === was.maxHealth && health - was.health > maxHealth * HEALED) play('heal');
      if (capacity < was.capacity) play('loot'); // Something heavier than nothing went into a bag.
    },
    /** A creature lost health. */
    struck(id: number, targetId: number): void {
      if (id === targetId) play('hit');
    },
    /** The player said something out loud. */
    said(text: string): void {
      const words = text.split('"')[0].trim().toLowerCase();
      if (spellByWords(words)) play('spell');
    },
  };
}
