/** Where a menu was asked for; `pointer` is the finger that is still down. */
export interface SecondPress { x: number; y: number; pointer?: number }
const HOLD_MS = 500;

/** The other way to press something with a finger: to stay on it. The click of that press does nothing. The mouse has mousePress.ts. */
export function onSecondPress(el: HTMLElement, run: (press: SecondPress) => void): void {
  let mouse = false, timer: ReturnType<typeof setTimeout> | undefined, finger: number | undefined, done = false;
  const ask = (x: number, y: number): void => {
    clearTimeout(timer);
    if (done || !el.isConnected) return; // Some phones ask twice for one long press.
    done = finger !== undefined;
    run({ x, y, pointer: finger });
  };
  el.addEventListener('pointerdown', ({ pointerType, pointerId, clientX, clientY, isPrimary }) => {
    clearTimeout(timer);
    done = false;
    mouse = pointerType === 'mouse';
    finger = pointerType === 'touch' ? pointerId : undefined;
    if (finger !== undefined && isPrimary) timer = setTimeout(() => ask(clientX, clientY), HOLD_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(type, () => clearTimeout(timer));
  el.addEventListener('contextmenu', event => {
    event.preventDefault();
    // Drawn again under the button of the mouse, this one never saw it go down.
    if (!mouse && (event as PointerEvent).pointerType !== 'mouse') ask(event.clientX, event.clientY);
  });
  el.addEventListener('click', event => {
    if (!done || !event.detail) return; // Keys have no press before them.
    done = false;
    event.stopImmediatePropagation();
  }, true);
}
