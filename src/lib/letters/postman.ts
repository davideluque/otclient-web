import type { LetterBox } from './letterBox';
import { comes, LETTERS, type Buttons, type Facts, type Letter, type Way } from './letters';

/** Between two letters. */
export const GAP_MS = 120_000;
/** One that had to go comes back no sooner than this. */
export const BACK_MS = 10_000;
/** It has to be quiet for so long before one comes. */
export const QUIET_MS = 2000;

export interface Look { now: number; way: Way; buttons: Buttons; facts: Facts;
  /** No window is open, nobody types, and nothing waits for a target. Asked only when it matters. */
  free: () => boolean }

/** Decides which letter is there now. It touches no page: the caller shows what it says. */
export function createPostman(box: LetterBox) {
  let open: Letter | null = null, quietSince: number | null = null, notBefore = -Infinity;
  const quietFor = (letter: Letter, { monster, target, hurt }: Facts): boolean => !target && !hurt && (!monster || !!letter.monsterInView);
  /** One that came for a passing reason and was not read keeps that reason. */
  const due = (letter: Letter, facts: Facts): boolean =>
    letter.when(facts) || box.has(letter) && !box.isRead(letter) && (letter.id === 'heal-early' || letter.id === 'new-spells');

  return {
    get open() { return open; },
    /** Called a few times a second. Returns the letter that is to be seen now. */
    look({ now, way, buttons, facts, free }: Look): Letter | null {
      for (const letter of LETTERS) if (letter.learned?.(facts) && !box.knows(letter, way)) {
        box.read(letter, way);
        if (open === letter) open = null;
      }
      if (open) {
        if (quietFor(open, facts) && free()) return open;
        open = null;
        notBefore = Math.max(notBefore, now + BACK_MS);
      }
      const next = LETTERS.find(letter => !box.knows(letter, way) && comes(letter, buttons) && due(letter, facts) && quietFor(letter, facts));
      if (!next || !free()) { quietSince = null; return null; }
      quietSince ??= now;
      if (now - quietSince < QUIET_MS || now < notBefore) return null;
      open = next;
      box.arrived(next);
      return next;
    },
    /** The player pressed OK. */
    read(way: Way, now: number): void {
      if (!open) return;
      box.read(open, way);
      open = null;
      notBefore = now + GAP_MS;
    },
    /** It goes without being read: the game ends, or a press was meant for something else. */
    away(now: number): void {
      if (open) notBefore = Math.max(notBefore, now + BACK_MS);
      open = null; quietSince = null;
    },
  };
}
