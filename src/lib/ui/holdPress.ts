/** Who pressed, and where; `pointer` is the finger, as long as it is down. */
export interface Press { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

const HOLD_MS = 500, SLACK_PX = 10;

/**
 * A short press on `el`, and one that stays on it: with a finger, or with the left button, the only one that every pointer has.
 * With a key or a second button down it means something else (mousePress.ts) and does not stay.
 * The click of a press that stayed does nothing, nor does one that began before `el` was drawn: that was meant for something else.
 * `tap` gets null for a key. Without `hold` every press is a short one.
 */
export function onPress(el: HTMLElement, tap: (press: Press | null) => void, hold?: (press: Press) => void): void {
  let press: Press | null = null, timer: ReturnType<typeof setTimeout> | undefined, held = false;
  const stayed = (): void => {
    clearTimeout(timer);
    if (!press || held || !el.isConnected) return; // Some phones ask twice for one long press.
    held = true;
    hold!(press);
  };
  el.addEventListener('pointerdown', ({ pointerType, pointerId, clientX: x, clientY: y, isPrimary, button, shiftKey, ctrlKey, metaKey, altKey }) => {
    clearTimeout(timer);
    held = false;
    press = pointerType === 'mouse' ? { by: 'mouse', x, y } : { by: 'finger', x, y, pointer: pointerId };
    if (hold && isPrimary && button === 0 && !(shiftKey || ctrlKey || metaKey || altKey)) timer = setTimeout(stayed, HOLD_MS);
  });
  el.addEventListener('mousedown', ({ buttons }) => { if (buttons & 2) clearTimeout(timer); });
  el.addEventListener('pointermove', ({ clientX, clientY }) => {
    if (press && Math.hypot(clientX - press.x, clientY - press.y) > SLACK_PX) clearTimeout(timer);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(type, () => clearTimeout(timer));
  if (hold) el.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (press?.by === 'finger') stayed();
  });
  el.addEventListener('click', event => {
    if (event.detail && (held || !press)) return;
    tap(event.detail ? press : null);
  });
}
