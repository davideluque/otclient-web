import { describe, expect, it } from 'vitest';
import { shareComputerScreen, type StripChoice } from '../lib/ui/chatStrip';
import { desktopPlan, type Box } from '../lib/ui/desktopPlan';

/** The unit of the interface on a computer (ui/interfaceSize.css). */
const tileOf = (width: number, height: number): number => shareComputerScreen(height, Math.max(.89, width / 1420), {}).tile;
const planOf = (width: number, height: number, size = 1, chat: StripChoice = {}) => desktopPlan(width, height, size, chat, tileOf(width, height));
const apart = (a: Box, b: Box): boolean =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

describe('the side panels of a computer', () => {
  it.each([[1366, 768], [1920, 1080], [1920, 950], [2560, 1440], [3440, 1440]])('never overlap and stay in the window at %i by %i', (width, height) => {
    const tile = tileOf(width, height);
    expect(planOf(width, height)).not.toBeNull();
    for (const size of [.9, 1, 1.25]) for (const chat of [{}, { folded: true }, { height: 20 }, { height: 1000, folded: false }]) {
      const plan = planOf(width, height, size, chat);
      if (!plan) continue; // The large interface can need more room than there is.
      const boxes = [plan.world, plan.bar, plan.chat, plan.right, plan.left];
      for (const [i, box] of boxes.entries()) {
        expect(Math.min(box.width, box.height)).toBeGreaterThan(0);
        expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(plan.gap - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(width - plan.gap + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(height - plan.gap);
        for (const other of boxes.slice(i + 1)) expect(apart(box, other)).toBe(true);
      }
      // Twelve squares, three switches and Loot nearby at both sides, because the squares stay in the middle.
      expect(20 * plan.slot).toBeLessThanOrEqual(plan.bar.width);
      // The server sends no more than 15 squares.
      expect(plan.world.width).toBeGreaterThanOrEqual(14 * tile);
      expect(plan.world.width).toBeLessThanOrEqual(15 * tile);
      expect(plan.world.height).toBeLessThanOrEqual(11 * tile);
    }
  });

  it.each([[1000, 640], [1280, 720], [1440, 900], [1512, 860], [1512, 982], [1728, 1117], [1200, 1900]])(
    'leave the whole window to the world at %i by %i', (width, height) => expect(planOf(width, height)).toBeNull());

  it('stay while the chat is pulled or folded, and its room goes to the world', () => {
    const usual = planOf(1920, 1080)!, folded = planOf(1920, 1080, 1, { folded: true })!, pulled = planOf(1920, 1080, 1, { height: 400, folded: false })!;
    expect(folded.world.height).toBeGreaterThan(usual.world.height);
    expect(pulled.world.height).toBeLessThan(usual.world.height);
    expect([folded.right, folded.left]).toEqual([usual.right, usual.left]);
  });
});
