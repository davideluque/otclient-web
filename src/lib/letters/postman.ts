import type { LetterBox } from './letterBox';
import { comes, LETTERS, type Buttons, type Facts, type Letter, type Way } from './letters';

/** Between two letters, also when the first one had to go. */
export const GAP_MS = 120_000;
/** The one that had to go comes back no sooner than this. */
export const BACK_MS = 10_000;
/** It has to be quiet for so long before one comes. */
export const QUIET_MS = 2000;

export interface Look { now: number; way: Way; buttons: Buttons; facts: Facts;
  /** No window is open, nobody types, and nothing waits for a target. Asked only when it matters. */
  free: () => boolean }

/** Decides which letter is there now. It touches no page: the caller shows what it says. */
export function createPostman(box: LetterBox) {
  let open: Letter | null = null, quietSince: number | null = null, notBefore = -Infinity;
  let back: { letter: Letter; from: number } | null = null;
  /** Beside a way up or down the button for attacking climbs, so the letter about it would say something wrong there. */
  const quietFor = (letter: Letter, facts: Facts): boolean => !facts.target && !facts.hurt && (!facts.monster || !!letter.monsterInView && !facts.wayUp);
  const from = (letter: Letter): number => back?.letter === letter ? back.from : notBefore;
  function interrupted(now: number): void {
    if (open) { back = { letter: open, from: now + BACK_MS }; notBefore = now + GAP_MS; }
    open = null;
  }
  /** One that came for a passing reason and was not read keeps that reason. */
  const due = (letter: Letter, facts: Facts): boolean =>
    letter.when(facts) || box.has(letter) && !box.isRead(letter) && (letter.id === 'heal-early' || letter.id === 'new-spells');

  return {
    get open() { return open; },
    /** Whether there is nothing left to say to somebody who plays this way. */
    done: (way: Way): boolean => LETTERS.every(letter => box.knows(letter, way)),
    /** Called a few times a second. Returns the letter that is to be seen now. */
    look({ now, way, buttons, facts, free }: Look): Letter | null {
      for (const letter of LETTERS) if (letter.learned?.(facts) && !box.knows(letter, way)) {
        box.read(letter, way);
        if (open === letter) { open = null; notBefore = now + GAP_MS; }
      }
      // The server can tell only now that it was read on another device.
      if (open && box.knows(open, way)) open = null;
      if (open) {
        if (quietFor(open, facts) && free()) return open;
        interrupted(now);
      }
      const next = LETTERS.find(letter => now >= from(letter) - QUIET_MS && !box.knows(letter, way) && comes(letter, buttons)
        && quietFor(letter, facts) && due(letter, facts));
      if (!next || !free()) { quietSince = null; return null; }
      quietSince ??= now;
      if (now - quietSince < QUIET_MS || now < from(next)) return null;
      open = next; back = null;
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
      interrupted(now);
      quietSince = null;
    },
  };
}
