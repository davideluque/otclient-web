import { RING_MS } from './holdTime';

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 3;

/** Goes once around the badge, clockwise from the top, and is full when the hold counts. */
function drawRing(badge: HTMLElement, ms: number, gone: number): SVGElement {
  const w = badge.offsetWidth, h = badge.offsetHeight, inset = WIDTH / 2;
  const r = Math.min(parseFloat(getComputedStyle(badge).borderTopLeftRadius) || 0, h / 2, w / 2);
  const ring = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  ring.setAttribute('class', 'hold-ring');
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  ring.setAttribute('aria-hidden', 'true');
  const right = w - inset, bottom = h - inset, arc = Math.max(0, r - inset);
  const corner = (x: number, y: number) => `A${arc} ${arc} 0 0 1 ${x} ${y}`;
  path.setAttribute('d', `M${w / 2} ${inset}H${right - arc}${corner(right, inset + arc)}V${bottom - arc}${corner(right - arc, bottom)}`
    + `H${inset + arc}${corner(inset, bottom - arc)}V${inset + arc}${corner(inset + arc, inset)}Z`);
  path.setAttribute('pathLength', '1');
  path.style.animationDuration = ms + 'ms';
  path.style.animationDelay = -gone + 'ms';
  ring.appendChild(path);
  badge.appendChild(ring);
  return ring;
}

/**
 * Shows a hold on its way at the hint of its button: the badge with
 * `data-hold` set to the button's drawn name. `noHint` makes one when none is
 * on screen, and takes it away with null.
 */
export function createHoldRing(noHint: (hold: { name: string; label: string } | null) => HTMLElement | null) {
  let badge: HTMLElement | null = null, ring: SVGElement | null = null, since = 0, made = false;
  function stop(): void {
    ring?.remove(); ring = null; badge = null;
    if (made) { made = false; noHint(null); }
  }
  return {
    /** Once per frame; null when nothing is held. */
    update(hold: { name: string; label: string; since: number; ms: number } | null, now: number): void {
      if (!hold) { if (ring) stop(); return; }
      if (ring && badge?.isConnected && ring.isConnected && since === hold.since) return;
      stop();
      const hints = [...document.querySelectorAll<HTMLElement>('[data-hold]')].filter(el => el.dataset.hold === hold.name && el.getClientRects().length);
      badge = hints.pop() ?? null;
      if (!badge) { badge = noHint(hold); made = badge !== null; }
      since = hold.since;
      if (badge) ring = drawRing(badge, Math.max(1, hold.ms - RING_MS), Math.max(0, now - hold.since - RING_MS));
    },
    stop,
  };
}
