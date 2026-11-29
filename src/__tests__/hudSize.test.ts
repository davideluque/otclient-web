import { describe, expect, it } from 'vitest';
import { HUD_SIZE_K, hudMetrics, hudUnitPx, parseHudSize } from '../lib/hudSize';

describe('hudSize', () => {
  it('medium at 1280x720 medium text is 1.5x today', () => {
    const root = 14 + 0.0055 * 1280 * 1; // medium text size root font
    const m = hudMetrics(hudUnitPx(root, 2));
    expect(m.barHeight).toBeCloseTo(18, 0);
    expect(m.numberFont).toBeCloseTo(13.5, 0);
    expect(m.level).toBeCloseTo(51, 0);
  });
  it('follows text size and screen size', () => {
    const small = hudUnitPx(12 + 0.005 * 1280, 2);
    const med = hudUnitPx(14 + 0.0055 * 1280, 2);
    const large = hudUnitPx(17 + 0.0062 * 1280, 2);
    expect(small).toBeLessThan(med);
    expect(med).toBeLessThan(large);
    expect(hudUnitPx(14 + 0.0055 * 1920, 2)).toBeGreaterThan(med);
  });
  it('HUD size steps are ordered and independent of text size', () => {
    expect(HUD_SIZE_K[1]).toBeLessThan(HUD_SIZE_K[2]);
    expect(HUD_SIZE_K[2]).toBeLessThan(HUD_SIZE_K[3]);
    expect(hudUnitPx(21, 3) / hudUnitPx(21, 2)).toBeCloseTo(HUD_SIZE_K[3] / HUD_SIZE_K[2]);
  });
  it('unit 1 (phones, desktop) reproduces today exactly with no growth', () => {
    expect(hudMetrics(1)).toEqual({ level: 34, barWidth: 140, barHeight: 12, numberFont: 9, height: 38, grow: 0 });
  });
  it('pushes the minimap and Battle list down by the real HUD growth', () => {
    const m = hudMetrics(2);
    expect(m.height - hudMetrics(1).height).toBe(m.grow);
  });
  it('parses saved values, defaulting to medium', () => {
    expect([null, '1', '2', '3', 'x'].map(parseHudSize)).toEqual([2, 1, 2, 3, 2]);
  });
});
