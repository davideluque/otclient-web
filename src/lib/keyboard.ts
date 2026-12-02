import { Direction } from './player';
import { observeSurfaces, topSurface } from './gamepad/focus';

// --- Key bindings ---

/**
 * Map from KeyboardEvent.code (physical key position) to a game action.
 * Using `code` instead of `key` makes bindings layout-independent —
 * WASD works on AZERTY (where the physical keys are ZQSD) and isn't
 * affected by Shift/CapsLock.
 */
export type KeyAction = { type: 'move'; dir: Direction } | { type: 'toggle'; id: string };

const DEFAULT_BINDINGS: Record<string, KeyAction> = {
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

  // Toggles
  KeyN: { type: 'toggle', id: 'night' },
};

// --- Keyboard input handler ---

export interface KeyboardHandle {
  /** The currently held movement direction, or null. */
  readonly heldDirection: Direction | null;
  /** Read the effective key for a walk poll, accounting for its physical press. */
  sampleHeldDirection(): Direction | null;
  /** Remove all listeners. */
  destroy(): void;
}

export interface KeyboardOptions {
  /** Custom bindings. Merged on top of defaults — pass a partial map to
   *  override specific keys while keeping the rest. */
  bindings?: Record<string, KeyAction>;
  /** Fires after the held movement direction changes, including release or blur. */
  onDirectionChange?: (cancelled: boolean) => void;
  /** A physical direction is about to disappear before a walk poll sampled it. */
  onMissedPress?: (dir: Direction, startedAt: number) => void;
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
  let heldDirection: Direction | null = null;
  let unsampledSince: number | null = null;
  let surfaces: MutationObserver | undefined;

  // Ordered stack of pressed movement keys — most recent at end.
  const moveStack: string[] = [];

  function setDirection(dir: Direction | null, keyDown = false) {
    if (dir === heldDirection) return;
    if (heldDirection !== null && unsampledSince !== null) opts.onMissedPress?.(heldDirection, unsampledSince);
    heldDirection = dir;
    if (dir === null) {
      surfaces?.disconnect();
      surfaces = undefined;
    } else {
      surfaces ??= observeSurfaces(checkFocus);
    }
    // Releasing the newest key can uncover an older, still-held key. A
    // subsequent poll can resume it, but the release itself is no new press.
    unsampledSince = keyDown && opts.onMissedPress ? performance.now() : null;
    opts.onDirectionChange?.(false);
  }

  function recalcDirection(keyDown = false) {
    // Walk the stack from most recent → oldest. First match wins.
    for (let i = moveStack.length - 1; i >= 0; i--) {
      const action = bindings[moveStack[i]];
      if (action?.type === 'move') {
        setDirection(action.dir, keyDown);
        return;
      }
    }
    setDirection(null);
  }

  function onKeyDown(e: KeyboardEvent) {
    const action = bindings[e.code];
    if (!action) return;
    if (e.defaultPrevented || uiOwnsKey(e.target)) return;

    if (action.type === 'move' && opts.onTurn && e.ctrlKey && e.code.startsWith('Arrow')) {
      e.preventDefault();
      onKeyUp(e);
      if (!e.repeat) opts.onTurn(action.dir);
      return;
    }
    if (action.type === 'move') {
      if (!heldKeys.has(e.code)) {
        // A key pressed in a dialog or before a blur stays there until release.
        if (e.repeat) return;
        heldKeys.add(e.code);
        moveStack.push(e.code);
      }
      recalcDirection(true);
      e.preventDefault();
    } else if (action.type === 'toggle') {
      // Ignore key repeat — toggles should fire once per press.
      if (e.repeat) return;
      opts.onToggle?.(action.id);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (!heldKeys.has(e.code)) return;
    if (uiOwnsKey(e.target)) { onBlur(); return; }
    heldKeys.delete(e.code);
    const idx = moveStack.indexOf(e.code);
    if (idx !== -1) moveStack.splice(idx, 1);
    recalcDirection();
  }

  function uiOwnsKey(target: EventTarget | null): boolean {
    return document.hidden || (target instanceof HTMLElement
      && (target.isContentEditable || !!target.closest('input,textarea,select,.quick-chat.open'))) || !!topSurface();
  }

  // A held press belongs to the world where it began. Losing focus or
  // opening a dialog cancels it, including a press still waiting for a poll.
  function onBlur() {
    heldKeys.clear();
    moveStack.length = 0;
    unsampledSince = null;
    surfaces?.disconnect();
    surfaces = undefined;
    if (heldDirection === null) return;
    heldDirection = null;
    opts.onDirectionChange?.(true);
  }

  function checkFocus() {
    if (heldDirection !== null && uiOwnsKey(document.activeElement)) onBlur();
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('focusin', checkFocus);
  document.addEventListener('visibilitychange', checkFocus);

  return {
    get heldDirection() { return heldDirection; },
    sampleHeldDirection() {
      unsampledSince = null;
      return heldDirection;
    },
    destroy() {
      surfaces?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('focusin', checkFocus);
      document.removeEventListener('visibilitychange', checkFocus);
    },
  };
}
