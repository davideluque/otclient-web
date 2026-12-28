/**
 * The panes that are open over the game, in the order they were opened. Escape closes the last one, one with each press,
 * and only stops the fight when none is open. The large ones that take every key (Settings, the map, a menu) close
 * themselves before this is asked. What always stands on the screen, such as the bars or the battle list, is not in it.
 */
interface Pane { close: () => void; asked: number }

/** A bag or a trade only goes when the server says so. Until then the next press is for the pane before it; without an answer it gets its turn again. */
const ANSWER_MS = 1500;

const open: Pane[] = [];
export const paneOpen = (): boolean => open.length > 0;

export interface PaneSlot {
  /** Opening one that is open already leaves it where it is in the order. */
  set(isOpen: boolean): void;
}

/** One pane; `close` does what its own close button does. */
export function paneSlot(close: () => void): PaneSlot {
  const pane: Pane = { close, asked: -Infinity };
  return {
    set: isOpen => {
      const at = open.indexOf(pane);
      if (isOpen && at < 0) { pane.asked = -Infinity; open.push(pane); }
      else if (!isOpen && at >= 0) open.splice(at, 1);
    },
  };
}

/** False when none is open, or all that are have been asked just now. */
export function closeLastPane(now = performance.now()): boolean {
  const pane = open.filter(({ asked }) => now - asked > ANSWER_MS).pop();
  if (!pane) return false;
  pane.asked = now;
  pane.close();
  return true;
}
