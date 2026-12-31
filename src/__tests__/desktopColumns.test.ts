// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { closeLastPane, dockedOr, paneSlot } from '../lib/openPanes';
import { createDesktopColumns } from '../lib/ui/desktopColumns';
import { desktopPlan, publishPlan } from '../lib/ui/desktopPlan';

const wide = desktopPlan(1440, 900, 1, {}), narrow = desktopPlan(1000, 700, 1, {});
const add = (className: string, parent: Element = document.body) => {
  const el = parent.appendChild(document.createElement('div'));
  el.className = className;
  return el;
};
let columns = createDesktopColumns();
afterEach(() => {
  columns.destroy();
  publishPlan(null);
  document.body.replaceChildren();
  columns = createDesktopColumns();
});
const show = (plan: typeof wide | null) => { publishPlan(plan); columns.arrange(); };

it('takes the windows in and gives them back to where they were', () => {
  const menu = add('menu'), button = add('game-menu-btn', menu), hud = add('hud'), letter = add('text-window');
  show(wide);
  expect(button.closest('.side-right')).not.toBeNull();
  expect(hud.closest('.side-right')).not.toBeNull();
  expect(letter.parentElement).toBe(document.body);
  show(null);
  expect(button.parentElement).toBe(menu);
  expect(hud.parentElement).toBe(document.body);
  expect(document.querySelector('.side')).toBeNull();
});

it('finds the place of a window that opens later, and what is gone does not come back', async () => {
  show(wide);
  const bags = add('container-pane'), numbers = add('game-metrics');
  await new Promise(done => setTimeout(done));
  expect(bags.closest('.side-left')).not.toBeNull();
  expect(numbers.parentElement).toBe(document.body); // The testers' long readout has no place in a column.
  bags.remove();
  show(null);
  expect(document.querySelector('.container-pane')).toBeNull();
});

it('puts everything into one column where there is no room for two', () => {
  const bags = add('container-pane');
  show(narrow);
  expect(bags.closest('.side-right')).not.toBeNull();
  show(wide);
  expect(bags.closest('.side-right')).toBeNull();
  expect(bags.closest('.side-left')).not.toBeNull();
});

it('leaves a window in its place when Escape closes what lies over the world', () => {
  const closed: string[] = [];
  const bag = paneSlot(() => { closed.push('bag'); }, dockedOr()), letter = paneSlot(() => { closed.push('letter'); });
  letter.set(true); bag.set(true);
  publishPlan(wide);
  expect([closeLastPane(1000), closeLastPane(1100)]).toEqual([true, false]);
  publishPlan(null);
  expect(closeLastPane(1200)).toBe(true);
  expect(closed).toEqual(['letter', 'bag']);
  bag.set(false); letter.set(false);
});
