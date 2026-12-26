/** Counts as held for this long after the release: a quick second tap still finds the same thing there. */
const SETTLE_MS = 400;

export interface PressHoldHandle {
  /** A finger or a mouse button is down on it, or was a moment ago. */
  readonly held: boolean;
  destroy(): void;
}

/** Watches for a finger or a mouse button held on `el`, also while a finger scrolls it. */
export function watchPress(el: HTMLElement): PressHoldHandle {
  const fingers = new Set<number>();
  let mouse = false, settled = -Infinity;
  const released = (): void => {
    if (!mouse && !fingers.size) settled = performance.now() + SETTLE_MS;
  };

  // The browser cancels the pointer of a finger that starts to scroll, so fingers are counted by touch events.
  // They always go to the element that was touched, also when a refresh has taken it out of the page.
  const onTouchStart = (event: TouchEvent): void => {
    const { target } = event;
    const down = Array.from(event.changedTouches, ({ identifier }) => identifier);
    for (const id of down) fingers.add(id);
    const onEnd = (end: Event): void => {
      for (const { identifier } of Array.from((end as TouchEvent).changedTouches)) fingers.delete(identifier);
      if (down.some(id => fingers.has(id))) return; // Another finger on the same element.
      for (const type of ['touchend', 'touchcancel']) target?.removeEventListener(type, onEnd);
      released();
    };
    for (const type of ['touchend', 'touchcancel']) target?.addEventListener(type, onEnd);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') mouse = true;
  };
  const onRelease = (event: PointerEvent): void => {
    if (!mouse || event.pointerType === 'touch') return;
    mouse = false;
    released();
  };
  // A button released outside the browser window sends nothing; the next move tells.
  const onMove = (event: PointerEvent): void => { if (event.buttons === 0) onRelease(event); };
  const onBlur = (): void => {
    mouse = false;
    fingers.clear();
  };

  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onRelease, true);
  window.addEventListener('pointercancel', onRelease, true);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('blur', onBlur);

  return {
    get held() { return mouse || fingers.size > 0 || performance.now() < settled; },
    destroy: () => {
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('blur', onBlur);
    },
  };
}
