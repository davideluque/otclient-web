import { Direction } from './player';
import type { WalkDirection } from './net/common/types';
import type { Pixel } from './types';

export interface JoystickHandle {
  /** The base DOM element. Attached to the parent in `createJoystick`. */
  readonly el: HTMLElement;
  /** Show or hide the joystick. */
  setVisible(visible: boolean): void;
  /** Remove the joystick from the DOM and unbind listeners. */
  destroy(): void;
}

export interface JoystickOptions {
  /** Where to attach the joystick DOM. Defaults to `document.body`. */
  parent?: HTMLElement;
  /** Fires when the active direction changes. `null` means released
   *  or inside the dead zone. */
  onChange: (dir: WalkDirection | null) => void;
}

const BASE_SIZE_PX: Pixel = 120;
const KNOB_SIZE_PX: Pixel = 50;
/** A stick or knob moved less than this fraction of its travel does nothing. */
export const DEAD_ZONE_FRACTION = 0.35;
// How much the dominant axis must exceed the secondary axis (as a ratio)
// before a direction change is accepted. Prevents accidental flips when
// the finger is near a diagonal. 1.0 = no hysteresis, 2.0 = very sticky.
const AXIS_DOMINANCE_RATIO = 1.5;

/**
 * Translate a knob displacement (pixels from the base center) into a cardinal
 * direction, applying a dead zone and axis-dominance hysteresis. Pure so
 * the math can be unit-tested without a DOM.
 *
 * `currentDir` enables hysteresis: the active direction is kept unless
 * the new direction's axis clearly dominates (by AXIS_DOMINANCE_RATIO).
 * Pass `null` for the initial press.
 */
export function directionFromKnob(
  dx: Pixel,
  dy: Pixel,
  radius: Pixel,
  currentDir: Direction | null = null,
  deadZoneFraction = DEAD_ZONE_FRACTION,
): Direction | null {
  const dist = Math.hypot(dx, dy);
  if (dist < radius * deadZoneFraction) return null;

  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  // Determine the raw candidate direction
  let candidate: Direction;
  if (absDx >= absDy) {
    candidate = dx > 0 ? Direction.East : Direction.West;
  } else {
    candidate = dy > 0 ? Direction.South : Direction.North;
  }

  // If we already have a direction, require clear dominance to switch
  // axes. This prevents flips when the finger wobbles near a diagonal.
  // A direction that the thumb no longer points to at all is not kept: the
  // user clearly reversed it.
  const still = currentDir === Direction.North ? dy < 0 : currentDir === Direction.South ? dy > 0 : currentDir === Direction.East ? dx > 0 : dx < 0;
  if (currentDir !== null && candidate !== currentDir && still) {
    const dominantAxis = Math.max(absDx, absDy), secondaryAxis = Math.min(absDx, absDy);
    if (dominantAxis < secondaryAxis * AXIS_DOMINANCE_RATIO) return currentDir; // Not dominant enough — keep current
  }

  return candidate;
}

/**
 * How far off straight (degrees) a push means the diagonal: from standing, and out of a straight walk, where a tired
 * thumb drifts. It lasts until SLANTED_KEEP. A push from standing that is neither this nor within UNCLEAR of straight
 * waits, or a diagonal would begin with a straight step.
 */
const SLANTED = 25, SLANTED_TURN = 28, SLANTED_KEEP = 15, UNCLEAR = 18;
/** The thumb rests there this long. Rolling from up to right it passes the diagonal in less: that is a turn (as CORNER_HOLD of the D-pad). */
export const SLANTED_MS = 90;

/** What a push means so far. */
export interface KnobWalk {
  walk: WalkDirection | null;
  /** What it walks once SLANTED_MS have passed since `since`. */
  wish: WalkDirection | null;
  since: number;
  /** A push that was let go before it was clear: one step this way. */
  flick?: WalkDirection;
}
export const KNOB_REST: KnobWalk = { walk: null, wish: null, since: 0 };

/** The straight way or the diagonal that a displacement means. Below `rest` of the radius no walk begins, below `release` it ends. */
export function followKnob(dx: Pixel, dy: Pixel, radius: Pixel, { walk, wish, since }: KnobWalk, now: number, rest = DEAD_ZONE_FRACTION, release = rest): KnobWalk {
  if (Math.hypot(dx, dy) < radius * (walk === null && wish === null ? rest : release)) {
    return walk === null && wish !== null ? { ...KNOB_REST, flick: wish } : KNOB_REST;
  }
  const ax = Math.abs(dx), ay = Math.abs(dy), off = Math.atan2(Math.min(ax, ay), Math.max(ax, ay)) * 180 / Math.PI;
  const diagonal: WalkDirection = dy < 0 ? dx > 0 ? 4 : 7 : dx > 0 ? 5 : 6;
  if (walk === diagonal && off >= SLANTED_KEEP) return { walk, wish: null, since };
  const straight = directionFromKnob(dx, dy, radius, walk !== null && walk < 4 ? walk as Direction : null, 0);
  const next = off >= (walk === null ? SLANTED : SLANTED_TURN) ? diagonal : walk === null && off >= UNCLEAR ? straight : null;
  if (next === null) return { walk: straight, wish: null, since };
  const from = wish === null || walk !== null && wish !== next ? now : since;
  return now - from >= SLANTED_MS ? { walk: next, wish: null, since } : { walk, wish: next, since: from };
}

/**
 * Create a virtual joystick overlay in the bottom-left of the parent. The
 * knob captures the pointer on touch/click and emits one of eight directions
 * while held; releasing or returning to the dead zone emits `null`.
 *
 * Hidden by default — call `setVisible(true)` when orientation/UI rules say
 * the joystick should be on screen.
 */
export function createJoystick(opts: JoystickOptions): JoystickHandle {
  const parent = opts.parent ?? document.body;

  const base = document.createElement('div');
  base.className = 'joystick';
  base.style.cssText = [
    'position:fixed',
    'bottom:calc(24px + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)))',
    'left:calc(24px + var(--game-inset-left, env(safe-area-inset-left, 0px)))',
    `width:${BASE_SIZE_PX}px`,
    `height:${BASE_SIZE_PX}px`,
    'border-radius:50%',
    'background:rgba(18,12,8,.4)',
    'border:2px solid #d8cbb0',
    'box-shadow:0 0 0 2px var(--gp-outline)',
    // Block native scroll/zoom gestures from interfering with the knob.
    'touch-action:none',
    'z-index:37', // Below a letter, the menu and its shade.
    'display:none',
    'user-select:none',
  ].join(';');

  const knob = document.createElement('div');
  knob.style.cssText = [
    'position:absolute',
    `width:${KNOB_SIZE_PX}px`,
    `height:${KNOB_SIZE_PX}px`,
    'left:50%',
    'top:50%',
    'border-radius:50%',
    'background:radial-gradient(circle at 50% 35%,#b5a184,#7d6b52)',
    'border:2px solid var(--gp-outline)',
    'box-sizing:border-box',
    'pointer-events:none',
    'transform:translate(-50%,-50%)',
  ].join(';');
  base.appendChild(knob);
  parent.appendChild(base);

  let activePointerId: number | null = null;
  let baseRect: DOMRect | null = null;
  let currentDir: WalkDirection | null = null;
  let push = KNOB_REST, clear: ReturnType<typeof setTimeout> | undefined;

  function setKnob(dx: Pixel, dy: Pixel) {
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  function emit(dir: WalkDirection | null) {
    if (dir === currentDir) return;
    currentDir = dir;
    opts.onChange(dir);
  }

  function reset() {
    setKnob(0, 0);
    clearTimeout(clear);
    push = KNOB_REST;
    emit(null);
  }

  function trySetPointerCapture(pointerId: number) {
    if (typeof base.setPointerCapture !== 'function') return;
    try {
      base.setPointerCapture(pointerId);
    } catch {
      // The browser can cancel a touch between pointerdown and capture.
    }
  }

  function tryReleasePointerCapture(pointerId: number) {
    if (typeof base.releasePointerCapture !== 'function') return;

    try {
      if (
        typeof base.hasPointerCapture !== 'function'
        || base.hasPointerCapture(pointerId)
      ) {
        base.releasePointerCapture(pointerId);
      }
    } catch {
      // Capture may already be gone after cancellation, blur, or page hide.
    }
  }

  function cancelActive() {
    const pointerId = activePointerId;
    activePointerId = null;
    baseRect = null;
    reset();

    if (pointerId !== null) tryReleasePointerCapture(pointerId);
  }

  /** Compute clamped knob displacement from a pointer event. */
  function knobDelta(e: PointerEvent): { dx: Pixel; dy: Pixel; r: Pixel } | null {
    if (!baseRect) return null;
    const cx = baseRect.left + baseRect.width / 2;
    const cy = baseRect.top + baseRect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const r = baseRect.width / 2;
    const dist = Math.hypot(dx, dy);
    if (dist > r) { dx = (dx / dist) * r; dy = (dy / dist) * r; }
    return { dx, dy, r };
  }

  function update(e: PointerEvent) {
    const d = knobDelta(e);
    if (!d) return;
    setKnob(d.dx, d.dy);
    follow(d);
  }

  function follow(d: { dx: Pixel; dy: Pixel; r: Pixel }) {
    clearTimeout(clear);
    push = followKnob(d.dx, d.dy, d.r, push, performance.now());
    if (push.flick !== undefined) emit(push.flick);
    emit(push.walk);
    // A thumb that rests sends no more events.
    if (push.wish !== null) clear = setTimeout(() => follow(d), push.since + SLANTED_MS + 1 - performance.now());
  }

  function onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    baseRect = base.getBoundingClientRect();
    trySetPointerCapture(e.pointerId);
    // Don't emit a direction on touch-down — wait for the drag to
    // establish intent. Just move the knob visually.
    const d = knobDelta(e);
    if (d) setKnob(d.dx, d.dy);
    e.preventDefault();
  }

  function onMove(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    update(e);
    e.preventDefault();
  }

  function endActive(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    if (e.type === 'pointerup') follow({ dx: 0, dy: 0, r: 1 });
    cancelActive();
  }

  function onLostPointerCapture(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    cancelActive();
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') cancelActive();
  }

  base.addEventListener('pointerdown', onDown);
  base.addEventListener('pointermove', onMove);
  base.addEventListener('pointerup', endActive);
  base.addEventListener('pointercancel', endActive);
  base.addEventListener('lostpointercapture', onLostPointerCapture);
  window.addEventListener('pointerup', endActive);
  window.addEventListener('pointercancel', endActive);
  window.addEventListener('blur', cancelActive);
  window.addEventListener('pagehide', cancelActive);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    el: base,
    setVisible(visible: boolean) {
      if (!visible) cancelActive();
      base.style.display = visible ? 'block' : 'none';
    },
    destroy() {
      cancelActive();
      base.removeEventListener('pointerdown', onDown);
      base.removeEventListener('pointermove', onMove);
      base.removeEventListener('pointerup', endActive);
      base.removeEventListener('pointercancel', endActive);
      base.removeEventListener('lostpointercapture', onLostPointerCapture);
      window.removeEventListener('pointerup', endActive);
      window.removeEventListener('pointercancel', endActive);
      window.removeEventListener('blur', cancelActive);
      window.removeEventListener('pagehide', cancelActive);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      base.remove();
    },
  };
}
