/**
 * The panes that are open over the game, in the order they were opened. Escape closes the last one, one with each press,
 * and only stops the fight when none is open. The large ones that take every key (Settings, the map, a menu) close
 * themselves before this is asked. What always stands on the screen, such as the bars or the battle list, is not in it.
 */
interface Pane { close: () => void }

const open: Pane[] = [];

export interface PaneSlot {
  /** Opening one that is open already leaves it where it is in the order. */
  set(isOpen: boolean): void;
}

/** One pane; `close` does what its own close button does. */
export function paneSlot(close: () => void): PaneSlot {
  const pane: Pane = { close };
  return {
    set: isOpen => {
      const at = open.indexOf(pane);
      if (isOpen && at < 0) open.push(pane);
      else if (!isOpen && at >= 0) open.splice(at, 1);
    },
  };
}

/** False when none was open. A bag only goes when the server says so: until then the next press is for the pane before it. */
export function closeLastPane(): boolean {
  const pane = open.pop();
  pane?.close();
  return !!pane;
}
