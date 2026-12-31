import { shownPlan } from './ui/desktopPlan';

/**
 * The panes that are open over the game, in the order they were opened. Escape closes the last one, one with each press,
 * and only stops the fight when none is open. The large ones that take every key (Settings, the map, a menu) close
 * themselves before this is asked. What always stands on the screen, such as the bars or the compact battle list, is not in it.
 */
/** `docked`: it has its own place in a column of the computer (ui/desktopColumns.ts) and covers nothing, so Escape leaves it open. */
type Kind = 'inventory' | 'whole-battle' | 'docked';
interface Pane { close: () => void; asked: number; kind?: Kind | (() => Kind | undefined) }
const kindOf = ({ kind }: Pane): Kind | undefined => typeof kind === 'function' ? kind() : kind;

/** A bag or a trade only goes when the server says so. Until then the next press is for the pane before it; without an answer it gets its turn again. */
const ANSWER_MS = 1500;

const open: Pane[] = [];
const covers = (pane: Pane): boolean => kindOf(pane) !== 'docked';
export const paneOpen = (): boolean => open.some(covers);
/** For the windows that stand in a column on a computer. */
export const dockedOr = (kind?: Kind) => (): Kind | undefined => shownPlan() ? 'docked' : kind;

/** On a phone the whole battle list gives the inventory its place back when a bag opens, too. */
export const closeWholeBattle = (): void => open.find(pane => kindOf(pane) === 'whole-battle')?.close();

export interface PaneSlot {
  /** Opening one that is open already leaves it where it is in the order. */
  set(isOpen: boolean): void;
}

/** One pane; `close` does what its own close button does. `kind` as a function: asked each time the whole battle list opens. */
export function paneSlot(close: () => void, kind?: Pane['kind']): PaneSlot {
  const pane: Pane = { close, asked: -Infinity, kind };
  return {
    set: isOpen => {
      const at = open.indexOf(pane);
      if (isOpen && at < 0) {
        if (kindOf(pane) === 'whole-battle') open.find(other => kindOf(other) === 'inventory')?.close();
        if (kindOf(pane) === 'inventory') closeWholeBattle();
        pane.asked = -Infinity;
        open.push(pane);
      } else if (!isOpen && at >= 0) open.splice(at, 1);
    },
  };
}

/** False when none is open, or all that are have been asked just now. */
export function closeLastPane(now = performance.now()): boolean {
  const pane = open.filter(each => covers(each) && now - each.asked > ANSWER_MS).pop();
  if (!pane) return false;
  pane.asked = now;
  pane.close();
  return true;
}
