import { Direction } from './player';
import { stripField } from './ui/chatStrip';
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

  // The letters around them walk diagonally, as in the original client.
  KeyQ: { type: 'move', dir: Diagonal.NorthWest },
  KeyE: { type: 'move', dir: Diagonal.NorthEast },
  KeyZ: { type: 'move', dir: Diagonal.SouthWest },
  KeyC: { type: 'move', dir: Diagonal.SouthEast },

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

/** One step in this key's direction, or null for a key that does not walk. */
export function walkingStep(code: string): { x: number; y: number } | null {
  const action = DEFAULT_BINDINGS[code];
  if (action?.type !== 'move') return null;
  const [x, y] = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]][action.dir];
  return { x, y };
}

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
  /** True while an open window takes the keys: none walks or turns then, nor one that is held already. */
  blocked?: (target: Element | null) => boolean;
  /** A hotkey takes this combination away from walking, even if its modifier comes up first. */
  hotkey?: (event: KeyboardEvent) => boolean;
  /** Fires once for a turn on the spot: Ctrl or Cmd with an arrow, Shift with W A S D. */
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

  // Keys that turned, or were pressed with Ctrl or Cmd for the browser. They come again and again while
  // held, also after Ctrl, Cmd or Shift is let go: they walk only when pressed again.
  const spent = new Set<string>();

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
    if (opts.blocked?.(e.target instanceof Element ? e.target : null)) return;

    const action = bindings[e.code];
    if (!action) return;

    if (!e.repeat) spent.delete(e.code);
    if (opts.hotkey?.(e)) {
      spent.add(e.code);
      unseen.delete(e.code);
      release(e.code);
      return;
    }
    if (action.type === 'move') {
      const letter = e.code.startsWith('Key'), command = e.ctrlKey || e.metaKey;
      const turns = opts.onTurn && action.dir < 4 && (e.code.startsWith('Arrow') ? command
        // Whoever walks with W held and presses Shift + 1 walks on.
        : letter && e.shiftKey && !command && !e.altKey && !heldKeys.has(e.code));
      if (turns) {
        e.preventDefault();
        unseen.delete(e.code);
        release(e.code);
        if (e.metaKey) letGo();
        if (e.repeat) return;
        spent.add(e.code);
        opts.onTurn!(action.dir as Direction);
        return;
      }
      // No key starts a walk while Cmd is down, and no letter while Ctrl is: Ctrl + W closes the tab,
      // so nobody should get used to Ctrl with the letters beside it.
      if (e.metaKey || letter && e.ctrlKey && !heldKeys.has(e.code)) {
        if (e.metaKey) letGo();
        if (!e.repeat) spent.add(e.code);
        // The page stays: Cmd with an arrow would leave it. Copy, undo and the like are the browser's.
        if (!letter || action.dir < 4) e.preventDefault();
        return;
      }
      if (spent.has(e.code)) { e.preventDefault(); return; }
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
    spent.delete(e.code);
    release(e.code);
  }

  function release(code: string) {
    if (!heldKeys.has(code)) return;
    heldKeys.delete(code);
    const idx = moveStack.indexOf(code);
    if (idx !== -1) moveStack.splice(idx, 1);
    const action = bindings[code];
    // Rolled through on the way to another key, a straight direction is not a tap.
    // A diagonal is always deliberate.
    if (unseen.delete(code) && action?.type === 'move' && (moveStack.length === 0 || action.dir >= 4)) {
      taps.push(action.dir);
      if (taps.length > MAX_TAPS) taps.shift();
    }
    recalcDirection();
  }

  // Clear all held keys when the window loses focus — prevents stuck
  // directions when alt-tabbing or switching apps.
  function onBlur() {
    letGo();
    spent.clear();
    taps = [];
  }

  function onFocus(event: FocusEvent) {
    if (!stripField(event.target)) return;
    for (const code of heldKeys) spent.add(code);
    letGo();
    taps = [];
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focusin', onFocus);

  return {
    get heldDirection() { return heldDirection !== null && opts.blocked?.(null) ? null : heldDirection; },
    takeTaps() {
      const taken = taps.length && opts.blocked?.(null) ? [] : taps;
      taps = [];
      unseen.clear();
      return taken;
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focusin', onFocus);
    },
  };
}
