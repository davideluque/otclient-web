import { Direction } from './player';
import type { WalkDirection } from './net/common/types';

/** Wire walk directions for the four diagonals (see WalkDirection). */
export const Diagonal = { NorthEast: 4, SouthEast: 5, SouthWest: 6, NorthWest: 7 } as const;

// --- Key bindings ---

/**
 * Map from KeyboardEvent.code (physical key position) to a game action.
 * Using `code` instead of `key` makes bindings layout-independent —
 * WASD works on AZERTY (where the physical keys are ZQSD) and isn't
 * affected by Shift/CapsLock.
 */
export type KeyAction = { type: 'move'; dir: WalkDirection } | { type: 'toggle'; id: string };

export const DEFAULT_BINDINGS: Record<string, KeyAction> = {
  // Arrow keys
  ArrowUp:    { type: 'move', dir: Direction.North },
  ArrowRight: { type: 'move', dir: Direction.East },
  ArrowDown:  { type: 'move', dir: Direction.South },
  ArrowLeft:  { type: 'move', dir: Direction.West },

  // WASD (physical position — works on any layout)
  KeyW: { type: 'move', dir: Direction.North },
  KeyD: { type: 'move', dir: Direction.East },
  KeyS: { type: 'move', dir: Direction.South },
  KeyA: { type: 'move', dir: Direction.West },

  // Numpad corners walk diagonally, as in the original client. `code`
  // names the physical key, so they also work with Num Lock off (when the
  // keys read Home / Page Up / End / Page Down). The stand-alone Home and
  // Page keys stay unbound: they scroll panes and the changelog.
  Numpad8: { type: 'move', dir: Direction.North },
  Numpad6: { type: 'move', dir: Direction.East },
  Numpad2: { type: 'move', dir: Direction.South },
  Numpad4: { type: 'move', dir: Direction.West },
  Numpad9: { type: 'move', dir: Diagonal.NorthEast },
  Numpad3: { type: 'move', dir: Diagonal.SouthEast },
  Numpad1: { type: 'move', dir: Diagonal.SouthWest },
  Numpad7: { type: 'move', dir: Diagonal.NorthWest },

  // Toggles
  KeyN: { type: 'toggle', id: 'night' },
};

// --- Keyboard input handler ---

/** Unseen taps kept, for a reader that comes late or never. */
const MAX_TAPS = 4;

export interface KeyboardHandle {
  /** The currently held movement direction (diagonals included), or null. */
  readonly heldDirection: WalkDirection | null;
  /**
   * The directions of keys pressed and released since the last call, in order,
   * without those rolled through on the way to another key.
   * A page that stalls longer than a tap gets both events at once, and
   * `heldDirection` never shows it. Call this at every look at the input.
   */
  takeTaps(): WalkDirection[];
  /** Remove all listeners. */
  destroy(): void;
}

export interface KeyboardOptions {
  /** Custom bindings. Merged on top of defaults — pass a partial map to
   *  override specific keys while keeping the rest. */
  bindings?: Record<string, KeyAction>;
  /** Fires once for a Ctrl-arrow turn. */
  onTurn?: (direction: Direction) => void;
  /** Fires on toggle actions (e.g. night mode). */
  onToggle?: (id: string) => void;
}

/**
 * Create a keyboard input handler. Tracks which movement direction is
 * currently held (last-pressed wins for simultaneous keys). Calls
 * `onToggle` for non-movement bindings.
 *
 * Returns a handle whose `heldDirection` can be polled each frame
 * (same pattern as the joystick's `onChange`).
 */
export function createKeyboard(opts: KeyboardOptions = {}): KeyboardHandle {
  const bindings = { ...DEFAULT_BINDINGS, ...opts.bindings };

  // Track which movement keys are currently pressed. Last-pressed wins
  // when multiple are held — matches how most games handle WASD.
  const heldKeys = new Set<string>();
  let heldDirection: WalkDirection | null = null;

  // Ordered stack of pressed movement keys — most recent at end.
  const moveStack: string[] = [];

  // Keys pressed since the last takeTaps, and those of them released again.
  const unseen = new Set<string>();
  let taps: WalkDirection[] = [];

  function recalcDirection() {
    // Walk the stack from most recent → oldest. First match wins.
    for (let i = moveStack.length - 1; i >= 0; i--) {
      const action = bindings[moveStack[i]];
      if (action?.type === 'move') {
        heldDirection = action.dir;
        return;
      }
    }
    heldDirection = null;
  }

  /** No key counts as held any more. Taps that are complete stay. */
  function letGo() {
    heldKeys.clear();
    unseen.clear();
    moveStack.length = 0;
    heldDirection = null;
  }

  // macOS does not tell of a key that is let go while Cmd is down: it would count as held for ever.
  const isCmd = (e: KeyboardEvent): boolean => e.key === 'Meta' || /^(Meta|OS)/.test(e.code);

  function onKeyDown(e: KeyboardEvent) {
    if (isCmd(e)) { letGo(); return; }
    // Ignore keys when an input/textarea is focused (e.g. chat).
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const action = bindings[e.code];
    if (!action) return;

    if (action.type === 'move' && opts.onTurn && e.ctrlKey && e.code.startsWith('Arrow') && action.dir < 4) {
      e.preventDefault();
      unseen.delete(e.code);
      onKeyUp(e);
      if (!e.repeat) opts.onTurn(action.dir as Direction);
      return;
    }
    if (action.type === 'move') {
      // Nor does a key start a walk while Cmd is down. The page stays: Cmd with an arrow would leave it.
      if (e.metaKey) { letGo(); e.preventDefault(); return; }
      if (!heldKeys.has(e.code)) {
        heldKeys.add(e.code);
        unseen.add(e.code);
        moveStack.push(e.code);
      }
      recalcDirection();
      e.preventDefault();
    } else if (action.type === 'toggle') {
      // Ignore key repeat — toggles should fire once per press.
      if (e.repeat) return;
      opts.onToggle?.(action.id);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (isCmd(e)) letGo();
    if (!heldKeys.has(e.code)) return;
    heldKeys.delete(e.code);
    const idx = moveStack.indexOf(e.code);
    if (idx !== -1) moveStack.splice(idx, 1);
    const action = bindings[e.code];
    // Rolled through on the way to another key, a straight direction is not a tap.
    // A diagonal is always deliberate.
    if (unseen.delete(e.code) && action?.type === 'move' && (moveStack.length === 0 || action.dir >= 4)) {
      taps.push(action.dir);
      if (taps.length > MAX_TAPS) taps.shift();
    }
    recalcDirection();
  }

  // Clear all held keys when the window loses focus — prevents stuck
  // directions when alt-tabbing or switching apps.
  function onBlur() {
    letGo();
    taps = [];
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    get heldDirection() { return heldDirection; },
    takeTaps() {
      const taken = taps;
      taps = [];
      unseen.clear();
      return taken;
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
