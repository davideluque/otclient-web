import { RING_MS } from '../holdTime';

const SVG = 'http://www.w3.org/2000/svg';

/** `badge` is sized with its border (box-sizing). Goes once around it, clockwise from the top, and is full when the hold counts. */
export function drawRing(badge: HTMLElement, ms: number, gone: number): SVGElement {
  // The sizes of a badge are hardly ever whole pixels, and offsetWidth would round them (#950).
  const style = getComputedStyle(badge), px = (value: string): number => parseFloat(value) || 0;
  const w = px(style.width) || badge.offsetWidth, h = px(style.height) || badge.offsetHeight, width = Math.max(3, h / 8), inset = width / 2;
  const radius = style.borderTopLeftRadius, r = Math.min(radius.includes('%') ? px(radius) / 100 * w : px(radius), h / 2, w / 2);
  const ring = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  ring.setAttribute('class', 'hold-ring');
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  ring.setAttribute('aria-hidden', 'true');
  // The place of a child counts from inside the border; the ring lies on it.
  Object.assign(ring.style, { left: -px(style.borderLeftWidth) + 'px', top: -px(style.borderTopWidth) + 'px', width: w + 'px', height: h + 'px' });
  const right = w - inset, bottom = h - inset, arc = Math.max(0, r - inset);
  const corner = (x: number, y: number) => `A${arc} ${arc} 0 0 1 ${x} ${y}`;
  path.setAttribute('d', `M${w / 2} ${inset}H${right - arc}${corner(right, inset + arc)}V${bottom - arc}${corner(right - arc, bottom)}`
    + `H${inset + arc}${corner(inset, bottom - arc)}V${inset + arc}${corner(inset + arc, inset)}Z`);
  path.setAttribute('pathLength', '1');
  path.setAttribute('stroke-width', String(width));
  path.style.animationDuration = ms + 'ms';
  path.style.animationDelay = -gone + 'ms';
  ring.appendChild(path);
  badge.appendChild(ring);
  return ring;
}

/** What the page shows for a hold on its way. */
export interface HoldHint { name: string; label: string; since: number }
/** A hint made for a button that has none on screen. */
export interface MadeHint { badge: HTMLElement; remove(): void }

/**
 * Shows each hold on its way at the hint of its button: the badge with
 * `data-hold` set to the button's drawn name. `makeHint` gives one when none
 * is on screen.
 */
export function createHoldRing(makeHint: (hold: HoldHint) => MadeHint | null) {
  const shown = new Map<string, { since: number; ring: SVGElement; made: MadeHint | null }>();
  function end(name: string): void {
    const old = shown.get(name);
    old?.ring.remove(); old?.made?.remove();
    shown.delete(name);
  }
  return {
    /** Once per frame, with every hold on its way. */
    update(holds: readonly HoldHint[], ms: number, now: number): void {
      for (const name of [...shown.keys()]) if (!holds.some(hold => hold.name === name)) end(name);
      for (const hold of holds) {
        const old = shown.get(hold.name);
        if (old?.ring.isConnected && old.since === hold.since) continue;
        end(hold.name);
        const hint = [...document.querySelectorAll<HTMLElement>('[data-hold]')].filter(el => el.dataset.hold === hold.name && el.getClientRects().length).pop();
        const made = hint ? null : makeHint(hold), badge = hint ?? made?.badge;
        if (badge) shown.set(hold.name, { since: hold.since, made,
          ring: drawRing(badge, Math.max(1, ms - RING_MS), Math.max(0, now - hold.since - RING_MS)) });
      }
    },
    stop(): void { for (const name of [...shown.keys()]) end(name); },
  };
}
