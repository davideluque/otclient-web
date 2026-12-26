/**
 * Which input the player used last on a computer (#707): the screen follows
 * it. A pad press switches to the controller at once. Going back needs a
 * click, a key or a clear mouse movement, so nudging the desk does not
 * throw away the big-screen layout. On a TV the controller look stays.
 */
export const MOUSE_TRAVEL_PX = 48;
export const MOUSE_WINDOW_MS = 400;

export interface InputFollower {
  /** The screen shows the controller's buttons and hints. */
  readonly pad: boolean;
  /** The controller is the input really used last, whatever the screen shows. */
  readonly used: boolean;
  /** A new pad press or stick push: the controller is in use. */
  padUsed(): void;
  /** The pad was unplugged: back to keyboard and mouse (a TV keeps the controller look). */
  padLeft(): void;
  /** The player chose how the screen looks (playStyle.ts). */
  refresh(): void;
  destroy(): void;
}

/**
 * `fromPad`: a key that another program sends for a controller's button.
 * `fixed`: the look the player chose, or null to follow the input.
 * `used`: the input really in use changed, whatever the screen shows.
 */
export function followInput(onChange: (pad: boolean) => void, tv: boolean, target: Window = window,
  fromPad: (e: KeyboardEvent) => boolean = () => false,
  { fixed = () => null, used }: { fixed?: () => boolean | null; used?: (pad: boolean) => void } = {}): InputFollower {
  let pad = tv;
  let shown = tv || (fixed() ?? pad);
  let travel = 0, since = 0, lastX = NaN, lastY = NaN;
  function set(next: boolean) {
    if (tv || next === pad) return;
    pad = next;
    travel = 0;
    used?.(pad);
    refresh();
  }
  function refresh() {
    const next = tv || (fixed() ?? pad);
    if (next === shown) return;
    shown = next;
    onChange(shown);
  }
  function pointer(e: PointerEvent) {
    if (e.type === 'pointerdown') { set(false); return; }
    if (!pad) return;
    if (e.timeStamp - since > MOUSE_WINDOW_MS) { travel = 0; since = e.timeStamp; }
    if (Number.isFinite(lastX)) travel += Math.hypot(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX; lastY = e.clientY;
    if (travel >= MOUSE_TRAVEL_PX) set(false);
  }
  function key(e: KeyboardEvent) {
    if (e.isTrusted && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) && !fromPad(e)) set(false);
  }
  const wheel = () => set(false);
  if (!tv) {
    target.addEventListener('pointerdown', pointer, true);
    target.addEventListener('pointermove', pointer, true);
    target.addEventListener('keydown', key, true);
    target.addEventListener('wheel', wheel, {capture: true, passive: true});
  }
  return {
    get pad() { return shown; },
    get used() { return pad; },
    padUsed() { lastX = NaN; set(true); },
    padLeft() { set(false); },
    refresh,
    destroy() {
      target.removeEventListener('pointerdown', pointer, true);
      target.removeEventListener('pointermove', pointer, true);
      target.removeEventListener('keydown', key, true);
      target.removeEventListener('wheel', wheel, true);
    },
  };
}

/**
 * Turns pad frames into "the pad was used" signals on new presses only:
 * a button that goes down, or a stick that crosses the walking dead zone
 * (the smallest push that does anything). A button or stick held while
 * the player uses the mouse does not keep switching back to the pad.
 */
export function padUseEdges(deadZone: number) {
  let held = new Set<string>();
  // One flag per stick: a held right stick must not hide a fresh left push.
  let sticks: boolean[] = [];
  return {
    /** `pressed` are the controls down this frame; `sticks` the stick positions. */
    sample(pressed: Iterable<string>, positions: readonly (readonly [number, number])[]): boolean {
      const now = new Set(pressed);
      const pushed = positions.map(([x, y]) => Math.hypot(x, y) >= deadZone);
      const edge = [...now].some(key => !held.has(key)) || pushed.some((on, i) => on && !sticks[i]);
      held = now; sticks = pushed;
      return edge;
    },
    reset() { held = new Set(); sticks = []; },
  };
}
