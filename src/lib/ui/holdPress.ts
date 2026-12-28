/** Who pressed, and where; `pointer` is the finger, as long as it is down. */
export interface Press { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

const HOLD_MS = 500, SLACK_PX = 10;
export const withKey = ({ shiftKey, ctrlKey, metaKey, altKey }: MouseEvent): boolean => shiftKey || ctrlKey || metaKey || altKey;

/** Whether the finger was down long enough, as the hardware saw it. */
export const longEnough = (down: PointerEvent, release: PointerEvent): boolean => release.timeStamp - down.timeStamp >= HOLD_MS;

/**
 * Runs `held` once a press has lasted long enough. A page that stood still for a moment hears of the finger only with one of its
 * next two pictures, after the timer: so whatever still waits is heard first, and a movement can call it off. Returns how to.
 * Given the release, that does not call off a press that did last long enough: `held` runs then, and hears that the finger is up.
 */
export function afterHold(down: PointerEvent, held: (up: boolean) => void): (release?: PointerEvent) => void {
  let frame = 0;
  const timer = setTimeout(() => { frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => held(false)); }); }, HOLD_MS);
  return release => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    if (release && longEnough(down, release)) held(true);
  };
}

/**
 * A short press on `el`, and one that stays on it, with a finger. A mouse only has the short one, however long it takes: its other
 * presses are in mousePress.ts, and one with a key is never a tap. `oneButton`: a pointer that has nothing else, so it can be held too.
 * The click of a press that stayed does nothing, nor does one that began before `el` was drawn: that was meant for something else.
 * `tap` gets null for a key. Without `hold` every press is a short one.
 */
export function onPress(el: HTMLElement, tap: (press: Press | null) => void, hold?: (press: Press) => void, oneButton = false): void {
  let press: Press | null = null, stop: ReturnType<typeof afterHold> = () => {}, held = false;
  const stayed = (up = false): void => {
    stop();
    if (!press || held || !el.isConnected) return; // Some phones ask twice for one long press.
    held = true;
    hold!(up ? { ...press, pointer: undefined } : press);
  };
  el.addEventListener('pointerdown', event => {
    const { pointerType, pointerId, clientX: x, clientY: y, isPrimary, button } = event;
    stop();
    held = false;
    press = pointerType === 'mouse' ? { by: 'mouse', x, y } : { by: 'finger', x, y, pointer: pointerId };
    if (hold && isPrimary && button === 0 && (press.by === 'finger' || oneButton)) stop = afterHold(event, stayed);
  });
  el.addEventListener('pointermove', ({ clientX, clientY }) => {
    if (press && Math.hypot(clientX - press.x, clientY - press.y) > SLACK_PX) { stop(); stop = () => {}; }
  });
  el.addEventListener('pointerup', event => { stop(event); stop = () => {}; });
  for (const type of ['pointercancel', 'pointerleave'] as const) el.addEventListener(type, () => stop());
  if (hold) el.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (press?.by === 'finger') stayed();
  });
  el.addEventListener('click', event => {
    if (event.detail && (held || !press || press.by === 'mouse' && withKey(event))) return;
    tap(event.detail ? press : null);
  });
}
