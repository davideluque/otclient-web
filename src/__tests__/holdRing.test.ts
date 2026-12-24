// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { createHoldRing } from '../lib/gamepad/holdRing';
import { DEFAULT_HOLD_MS, loadHoldMs, saveHoldMs } from '../lib/gamepad/holdTime';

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

it('keeps the chosen time and ignores one that is not a choice', () => {
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
  saveHoldMs(300);
  expect(loadHoldMs()).toBe(300);
  localStorage.setItem('jamera.pad.holdMs', '7');
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
});
