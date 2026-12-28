// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createHoldRing } from '../lib/gamepad/holdRing';
import { DEFAULT_HOLD_MS, loadHoldMs, saveHoldMs } from '../lib/holdTime';

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); });

/** jsdom lays nothing out: every badge counts as on screen unless it says otherwise. */
function badge(name: string, shown = true): HTMLElement {
  const el = document.body.appendChild(document.createElement('span'));
  el.dataset.hold = name;
  el.getClientRects = () => (shown ? [{}] : []) as unknown as DOMRectList;
  return el;
}
const hold = (since = 0, name = 'R3') => ({ name, label: 'More', since });
const none = () => { throw Error('there is a hint'); };

it('draws the ring on the visible hint of that button and takes it away', () => {
  const other = badge('✕'), hidden = badge('R3', false), shown = badge('R3');
  const ring = createHoldRing(none);
  ring.update([hold()], 500, 200);
  expect(shown.querySelectorAll('.hold-ring')).toHaveLength(1);
  expect(other.childElementCount + hidden.childElementCount).toBe(0);
  ring.update([hold()], 500, 300);
  expect(shown.querySelectorAll('.hold-ring')).toHaveLength(1);
  ring.update([], 500, 320);
  expect(shown.childElementCount).toBe(0);
});

it('gives every button held at once its own ring', () => {
  const r3 = badge('R3'), l3 = badge('L3'), ring = createHoldRing(none);
  ring.update([hold(), hold(50, 'L3')], 500, 260);
  expect([r3.childElementCount, l3.childElementCount]).toEqual([1, 1]);
  ring.update([hold(50, 'L3')], 500, 300);
  expect([r3.childElementCount, l3.childElementCount]).toEqual([0, 1]);
  ring.stop();
  expect(l3.childElementCount).toBe(0);
});

it('goes on where it was when the hint is drawn again meanwhile', () => {
  const first = badge('R3'), ring = createHoldRing(none);
  ring.update([hold()], 500, 200);
  first.remove();
  const second = badge('R3');
  ring.update([hold()], 500, 350);
  const path = second.querySelector<SVGPathElement>('.hold-ring path')!;
  expect([path.style.animationDuration, path.style.animationDelay]).toEqual(['300ms', '-150ms']);
});

it('makes a hint when the button has none, once, and takes it back', () => {
  let made = 0;
  const ring = createHoldRing(({ label }) => {
    made++;
    const el = document.body.appendChild(document.createElement('div'));
    el.textContent = label;
    return { badge: el.appendChild(document.createElement('span')), remove: () => el.remove() };
  });
  ring.update([hold()], 500, 200);
  ring.update([hold()], 500, 250);
  expect([made, document.body.textContent]).toEqual([1, 'More']);
  ring.update([], 500, 300);
  expect(document.body.childElementCount).toBe(0);
});

// The size of a button at 1280 by 720 with Small, Medium and Large (gamePanel.css): never a whole pixel.
it.each([[.811, .9], [.901, 1], [1.127, 1.25]])('lies exactly on the frame of its button, at %s pixels per unit (#950)', (unit, px) => {
  for (const [round, wide] of [[true, 28], [false, 41.3]] as const) {
    const el = badge('R3'), w = wide * unit, h = 28 * unit, border = 1.5 * unit;
    Object.assign(el.style, { boxSizing: 'border-box', width: w + 'px', height: h + 'px', border: border + 'px solid red', borderRadius: round ? '50%' : 4 * px + 'px' });
    const ring = createHoldRing(none);
    ring.update([hold()], 500, 200);
    const svg = el.querySelector<SVGElement>('.hold-ring')!, path = svg.querySelector('path')!;
    // Its place counts from inside the border, so it starts that much before.
    expect([svg.style.left, svg.style.top, svg.style.width, svg.style.height].map(parseFloat)).toEqual([-border, -border, w, h].map(n => expect.closeTo(n, 3)));
    expect(svg.getAttribute('viewBox')!.split(' ').map(Number)).toEqual([0, 0, w, h].map(n => expect.closeTo(n, 3)));
    // Its outer edge is the outer edge of the frame, in the corners too.
    const [, top, right, arc] = /^M\S+ (\S+)H(\S+?)A(\S+) /.exec(path.getAttribute('d')!)!.map(Number), half = Number(path.getAttribute('stroke-width')) / 2;
    expect(top - half).toBeCloseTo(0, 3);
    expect(arc + half).toBeCloseTo(round ? h / 2 : 4 * px, 3);
    expect(right + arc + half).toBeCloseTo(w, 3);
    ring.stop();
    el.remove();
  }
});

it('keeps the chosen time and ignores one that is not a choice', () => {
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
  saveHoldMs(300);
  expect(loadHoldMs()).toBe(300);
  localStorage.setItem('otclient.pad.holdMs', '7');
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
});
