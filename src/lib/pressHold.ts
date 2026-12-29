/** Counts as held for this long after the release: a quick second tap still finds the same thing there. */
const SETTLE_MS = 400;

/** Stands for the mouse and the pen, which are only ever down once. A finger has its own number, from 0. */
export const MOUSE = -1;
export const pointerKey = (event: PointerEvent): number => event.pointerType === 'touch' ? event.pointerId : MOUSE;

/**
 * Tells which pointer was released, wherever that happened. `lost`: the window or the page is no longer in front,
 * and a release may never be told.
 */
export function watchRelease(released: (pointer: number, event?: PointerEvent) => void, lost: () => void): () => void {
  const onRelease = (event: PointerEvent): void => released(pointerKey(event), event);
  // A button released outside the browser window sends nothing; the next event of the mouse tells.
  const onMouse = (event: MouseEvent): void => {
    if (event.buttons === 0 && (event as PointerEvent).pointerType !== 'touch') released(MOUSE);
  };
  const onVisibility = (): void => { if (document.visibilityState === 'hidden') lost(); };
  const ends = ['pointerup', 'pointercancel'] as const, moves = ['pointermove', 'pointerover', 'wheel'] as const;
  for (const type of ends) window.addEventListener(type, onRelease, true);
  for (const type of moves) window.addEventListener(type, onMouse, { capture: true, passive: true });
  window.addEventListener('blur', lost);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    for (const type of ends) window.removeEventListener(type, onRelease, true);
    for (const type of moves) window.removeEventListener(type, onMouse, true);
    window.removeEventListener('blur', lost);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export interface PressHoldHandle {
  /** A finger or a mouse button is down on it, or was a moment ago. */
  readonly held: boolean;
  /** Forgets whatever is down. */
  reset(): void;
  destroy(): void;
}

/** Watches for a finger or a mouse button held on `el`, also while a finger scrolls it. */
export function watchPress(el: HTMLElement): PressHoldHandle {
  const fingers = new Set<number>();
  let mouse = false, settled = -Infinity;
  const settle = (): void => {
    if (!mouse && !fingers.size) settled = performance.now() + SETTLE_MS;
  };
  const reset = (): void => {
    mouse = false;
    fingers.clear();
    settled = -Infinity;
  };

  // The browser cancels the pointer of a finger that starts to scroll, so fingers are counted by touch events.
  // They always go to the element that was touched, also when a refresh has taken it out of the page.
  const onTouchStart = (event: TouchEvent): void => {
    const { target } = event;
    const down = Array.from(event.changedTouches, ({ identifier }) => identifier);
    for (const id of down) fingers.add(id);
    const onEnd = (end: Event): void => {
      let ours = false;
      for (const { identifier } of Array.from((end as TouchEvent).changedTouches)) ours = fingers.delete(identifier) || ours;
      if (down.some(id => fingers.has(id))) return; // Another finger on the same element.
      for (const type of ['touchend', 'touchcancel']) target?.removeEventListener(type, onEnd);
      if (ours) settle();
    };
    for (const type of ['touchend', 'touchcancel']) target?.addEventListener(type, onEnd);
  };
  // Every touch names all fingers on the screen: one that is not among them has gone without a word.
  const onAnyTouch = (event: TouchEvent): void => {
    const there = new Set(Array.from(event.touches, ({ identifier }) => identifier));
    for (const id of fingers) if (!there.has(id)) fingers.delete(id);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') mouse = true;
  };
  const stopReleases = watchRelease(pointer => {
    if (!mouse || pointer !== MOUSE) return;
    mouse = false;
    settle();
  }, reset);

  window.addEventListener('touchstart', onAnyTouch, { capture: true, passive: true });
  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('pointerdown', onPointerDown);

  return {
    get held() { return mouse || fingers.size > 0 || performance.now() < settled; },
    reset,
    destroy: () => {
      stopReleases();
      window.removeEventListener('touchstart', onAnyTouch, true);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('pointerdown', onPointerDown);
      reset();
    },
  };
}
