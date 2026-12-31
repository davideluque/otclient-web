import { describe, expect, it } from 'vitest';
import { desktopPlan, type Box } from '../lib/ui/desktopPlan';

const sizes = [[900, 720], [1000, 600], [1280, 720], [1366, 650], [1366, 768], [1440, 900], [1920, 1080], [2560, 1440], [3440, 1440], [1200, 1900]];
const apart = (a: Box, b: Box): boolean =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

describe('the places on a computer', () => {
  it.each(sizes)('never overlap and stay in the window at %i by %i', (width, height) => {
    for (const size of [.9, 1, 1.25]) for (const chat of [{}, { folded: true }, { height: 20 }, { height: 1000, folded: false }]) {
      const plan = desktopPlan(width, height, size, chat);
      const boxes = [plan.world, plan.bar, plan.chat, plan.right, ...plan.left ? [plan.left] : []];
      for (const [i, box] of boxes.entries()) {
        expect(box.width).toBeGreaterThan(0);
        expect(box.height).toBeGreaterThan(0);
        expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(plan.gap - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(width - plan.gap + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(height - plan.gap);
        for (const other of boxes.slice(i + 1)) expect(apart(box, other)).toBe(true);
      }
      // The twelve squares of the action bar, 6 between them, 20 between the two groups, 6 and a line of 2 at each end.
      expect(12 * plan.slot + 10 * 6 + 20 + 2 * 8).toBeLessThanOrEqual(plan.bar.width);
      expect(plan.slot).toBeGreaterThanOrEqual(30);
      // The server sends no more than this around the character.
      expect(plan.world.width).toBeLessThanOrEqual(15 * plan.tile);
      expect(plan.world.height).toBeLessThanOrEqual(11 * plan.tile);
    }
  });

  it.each([[1366, 768, 64, 14], [1440, 900, 64, 14], [1920, 1080, 96, 14], [3440, 1440, 128, 15]])(
    'shows large figures and enough squares at %i by %i', (width, height, tile, columns) => {
      const plan = desktopPlan(width, height, 1, {});
      expect(plan.tile).toBe(tile);
      expect(Math.floor(plan.world.width / tile)).toBe(columns);
      expect(plan.world.height / tile).toBeGreaterThan(7.7); // Enough to see a monster four squares away.
    });

  it('keeps the size of the figures while the chat is pulled or folded, and gives its room to the world', () => {
    const usual = desktopPlan(1920, 1080, 1, {}), folded = desktopPlan(1920, 1080, 1, { folded: true });
    const pulled = desktopPlan(1920, 1080, 1, { height: 400, folded: false });
    expect([folded.tile, pulled.tile]).toEqual([usual.tile, usual.tile]);
    expect(folded.world.height).toBeGreaterThan(usual.world.height);
    expect(pulled.world.height).toBeLessThan(usual.world.height);
    expect([folded.right, folded.left]).toEqual([usual.right, usual.left]);
  });

  it('has one column where two would leave too little of the world', () => {
    expect(desktopPlan(1100, 700, 1, {}).left).toBeNull();
    expect(desktopPlan(1280, 720, 1, {}).left).not.toBeNull();
  });
});
