import type { LetterBox } from './letterBox';
import { comes, LETTERS, type Buttons, type Facts, type Letter } from './letters';

export const GAP_MS = 120_000;
export const BACK_MS = 10_000;
export const QUIET_MS = 2000;

interface Look { now: number; buttons: Buttons; facts: Facts; free(): boolean }

/** Only the interrupted letter can return before the two minutes are up. */
export function createPostman(box: LetterBox) {
  let open: Letter | null = null, back: Letter | null = null;
  let quietSince: number | null = null, last = -Infinity;

  function away(now: number): void {
    quietSince = null;
    if (!open) return;
    back = open;
    open = null;
    last = now;
  }

  return {
    get open() { return open; },
    done: () => LETTERS.every(box.isRead),
    look({ now, buttons, facts, free }: Look): Letter | null {
      if (facts.target || facts.hurt || facts.monster) { away(now); return null; }
      const available = (letter: Letter) => !box.isRead(letter) && comes(letter, buttons);
      if (open) {
        if (available(open) && free()) return open;
        away(now);
        return null;
      }
      const retry = back && available(back) ? back : null;
      const due = last + (retry ? BACK_MS : GAP_MS);
      if (now < due - QUIET_MS) return null;
      const next = retry ?? LETTERS.find(letter => available(letter) && (box.has(letter) || letter.when(facts)));
      if (!next || !free()) { quietSince = null; return null; }
      quietSince ??= now;
      if (now < due || now - quietSince < QUIET_MS) return null;
      open = next;
      back = null;
      box.arrived(next);
      return next;
    },
    read(now: number): void {
      if (!open) return;
      box.read(open);
      quietSince = null;
      open = null;
      last = now;
    },
    away,
  };
}
