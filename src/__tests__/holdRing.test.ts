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
const hold = (since = 0) => ({ name: 'R3', label: 'More', since, ms: 500 });

it('draws the ring on the visible hint of that button and takes it away', () => {
  const other = badge('✕'), hidden = badge('R3', false), shown = badge('R3');
  const ring = createHoldRing(() => { throw Error('there is a hint'); });
  ring.update(hold(), 200);
  expect(shown.querySelectorAll('.hold-ring')).toHaveLength(1);
  expect(other.childElementCount + hidden.childElementCount).toBe(0);
  ring.update(hold(), 300);
  expect(shown.querySelectorAll('.hold-ring')).toHaveLength(1);
  ring.update(null, 320);
  expect(shown.childElementCount).toBe(0);
});

it('goes on where it was when the hint is drawn again meanwhile', () => {
  const first = badge('R3'), ring = createHoldRing(() => null);
  ring.update(hold(), 200);
  first.remove();
  const second = badge('R3');
  ring.update(hold(), 350);
  const path = second.querySelector<SVGPathElement>('.hold-ring path')!;
  expect([path.style.animationDuration, path.style.animationDelay]).toEqual(['300ms', '-150ms']);
});

it('asks for a hint when the button has none, and gives it back', () => {
  const asked: Array<string | null> = [], made = document.createElement('span');
  const ring = createHoldRing(wanted => { asked.push(wanted && wanted.label); return wanted && document.body.appendChild(made); });
  ring.update(hold(), 200);
  ring.update(hold(), 250);
  ring.update(null, 300);
  ring.update(null, 320);
  expect(asked).toEqual(['More', null]);
});

it('keeps the chosen time and ignores one that is not a choice', () => {
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
  saveHoldMs(300);
  expect(loadHoldMs()).toBe(300);
  localStorage.setItem('jamera.pad.holdMs', '7');
  expect(loadHoldMs()).toBe(DEFAULT_HOLD_MS);
});
