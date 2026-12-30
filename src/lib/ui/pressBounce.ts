/**
 * How every button answers a press (#1240): it grows a little, stays so while it is held, and settles back.
 * It never gets smaller than it was: the edge must not move away from under a finger.
 * Only the picture moves, and only here: what the press does is up to the button, and does not wait for this.
 */
const POP_MS = 130, SETTLE_MS = 130;
/** Pressed again and again, as the attack button is, it only grows and settles, without the jump. */
const CALM_MS = 400;
/** So many pixels at most, so that a wide row moves no more than a round button. */
const GROW = .08, GROW_PX = 6;

interface Bounce { down: boolean; popping: boolean; since: number; base: Keyframe; move?: Animation }
const bounces = new WeakMap<HTMLElement, Bounce>();

const noMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The button at rest (0), pressed (1) or at the top of its jump (2). Where the device asks for no motion it lights up instead. */
function look(el: HTMLElement, base: Keyframe, step: 0 | 1 | 2): Keyframe {
  if (base.filter !== undefined) return { filter: `${base.filter} brightness(${1 + step * .15})` };
  const grow = Math.min(GROW, GROW_PX / Math.max(el.offsetWidth, el.offsetHeight, 1));
  return { transform: `${base.transform} scale(${1 + grow * step / 2})` };
}

/** One movement takes the place of another: that the first was called off is no error to report. */
function move(el: HTMLElement, frames: Keyframe[], how: KeyframeAnimationOptions): Animation {
  const animation = el.animate(frames, { ...how, id: 'press-bounce' });
  (animation.finished as Promise<Animation> | undefined)?.catch(() => {});
  return animation;
}

function settle(el: HTMLElement, bounce: Bounce): void {
  const { base } = bounce, back = move(el, [look(el, base, 1), look(el, base, 0)], { duration: SETTLE_MS, easing: 'ease-out' });
  bounce.move?.cancel();
  bounce.move = back;
  back.onfinish = () => { if (bounce.move === back) bounce.move = undefined; };
}

export function pressDown(el: HTMLElement): void {
  if (!el.animate) return;
  const last = bounces.get(el), now = performance.now();
  if (last?.down) return;
  let base = last?.move && last.base;
  if (!base) {
    const { transform, filter } = getComputedStyle(el), own = (value: string): string => value === 'none' ? '' : value;
    base = noMotion() ? { filter: own(filter) } : { transform: own(transform) };
  }
  const calm = !!last && now - last.since < CALM_MS;
  const bounce: Bounce = { down: true, popping: true, since: now, base };
  const pop = move(el, [look(el, base, 0), ...calm ? [] : [{ ...look(el, base, 2), offset: .55 }], look(el, base, 1)],
    { duration: calm ? POP_MS / 2 : POP_MS, easing: 'ease-out', fill: 'forwards' });
  last?.move?.cancel();
  bounce.move = pop;
  bounces.set(el, bounce);
  // A quick tap still shows the whole of it.
  pop.onfinish = () => {
    bounce.popping = false;
    if (!bounce.down && bounce.move === pop) settle(el, bounce);
  };
}

export function pressUp(el: HTMLElement): void {
  const bounce = bounces.get(el);
  if (!bounce?.down) return;
  bounce.down = false;
  if (!bounce.popping) settle(el, bounce);
}

/** The button a finger or the mouse is on. */
const buttonOf = (target: EventTarget | null): HTMLElement | null => {
  const el = target instanceof Element ? target.closest<HTMLElement>('button,[role=button]') : null;
  return el && !(el as HTMLButtonElement).disabled ? el : null;
};

/** A press that is over at once: a key, or the controller in a menu. */
export function pressTap(el: HTMLElement): void {
  if (bounces.get(el)?.down) return;
  pressDown(el);
  pressUp(el);
}

/** For the whole page, as long as it lives: finger and mouse, and the keys and the controller, whose presses come as a click without a pointer. */
export function watchPresses(): void {
  const held = new Map<number, HTMLElement>(), early = { capture: true, passive: true };
  const release = ({ pointerId }: PointerEvent): void => {
    const el = held.get(pointerId);
    held.delete(pointerId);
    if (el) pressUp(el);
  };
  window.addEventListener('pointerdown', event => {
    release(event);
    const el = event.button ? null : buttonOf(event.target);
    if (!el) return;
    held.set(event.pointerId, el);
    pressDown(el);
  }, early);
  window.addEventListener('pointerup', release, early);
  window.addEventListener('pointercancel', release, early);
  window.addEventListener('blur', () => {
    for (const el of held.values()) pressUp(el);
    held.clear();
  });
  window.addEventListener('click', event => {
    const el = event.detail ? null : buttonOf(event.target);
    if (el) pressTap(el);
  }, early);
}
