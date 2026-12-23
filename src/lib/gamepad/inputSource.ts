/**
 * Which input the player used last on a computer (#707): the screen follows
 * it. A pad press switches to the controller at once. Going back needs a
 * click, a key or a clear mouse movement, so nudging the desk does not
 * throw away the big-screen layout. On a TV the controller look stays.
 */
export const MOUSE_TRAVEL_PX = 48;
export const MOUSE_WINDOW_MS = 400;

export interface InputFollower {
  readonly pad: boolean;
  /** A pad button or stick moved: the controller is in use. */
  padUsed(): void;
  destroy(): void;
}

export function followInput(onChange: (pad: boolean) => void, tv: boolean, target: Window = window): InputFollower {
  let pad = tv;
  let travel = 0, since = 0, lastX = NaN, lastY = NaN;
  function set(next: boolean) {
    if (tv || next === pad) return;
    pad = next;
    travel = 0;
    onChange(pad);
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
    if (e.isTrusted && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) set(false);
  }
  const wheel = () => set(false);
  if (!tv) {
    target.addEventListener('pointerdown', pointer, true);
    target.addEventListener('pointermove', pointer, true);
    target.addEventListener('keydown', key, true);
    target.addEventListener('wheel', wheel, {capture: true, passive: true});
  }
  return {
    get pad() { return pad; },
    padUsed() { lastX = NaN; set(true); },
    destroy() {
      target.removeEventListener('pointerdown', pointer, true);
      target.removeEventListener('pointermove', pointer, true);
      target.removeEventListener('keydown', key, true);
      target.removeEventListener('wheel', wheel, true);
    },
  };
}
