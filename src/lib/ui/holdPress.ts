/** Who pressed, and where; `pointer` is the finger, as long as it is down. */
export interface Press { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

const HOLD_MS = 500, SLACK_PX = 10;
const withKey = ({ shiftKey, ctrlKey, metaKey, altKey }: MouseEvent): boolean => shiftKey || ctrlKey || metaKey || altKey;

/**
 * A short press on `el`, and one that stays on it: with a finger, or with the left button, the only one that every pointer has.
 * A mouse with a key or a second button down means something else (mousePress.ts): never a hold, and with a key never a tap.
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
  el.addEventListener('pointerdown', event => {
    const { pointerType, pointerId, clientX: x, clientY: y, isPrimary, button } = event;
    clearTimeout(timer);
    held = false;
    press = pointerType === 'mouse' ? { by: 'mouse', x, y } : { by: 'finger', x, y, pointer: pointerId };
    if (hold && isPrimary && button === 0 && !(press.by === 'mouse' && withKey(event))) timer = setTimeout(stayed, HOLD_MS);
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
    if (event.detail && (held || !press || press.by === 'mouse' && withKey(event))) return;
    tap(event.detail ? press : null);
  });
}
