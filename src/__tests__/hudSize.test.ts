import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUD_SIZE_K, HUD_UNIT_MIN, PAGE_UNITS, hudUnitPx, parseHudSize } from '../lib/hudSize';

describe('hudSize', () => {
  it('is one pixel at 1280 wide with medium text and bars', () => {
    expect(hudUnitPx(1280, 2, 2)).toBe(1);
  });
  it('follows text size and screen size', () => {
    expect(hudUnitPx(1280, 1, 2)).toBeLessThan(hudUnitPx(1280, 2, 2));
    expect(hudUnitPx(1280, 2, 2)).toBeLessThan(hudUnitPx(1280, 3, 2));
    expect(hudUnitPx(1920, 2, 2)).toBe(1.5);
  });
  it('bar size steps are ordered and independent of text size', () => {
    expect(HUD_SIZE_K[1]).toBeLessThan(HUD_SIZE_K[2]);
    expect(HUD_SIZE_K[2]).toBeLessThan(HUD_SIZE_K[3]);
    expect(hudUnitPx(1280, 3, 3) / hudUnitPx(1280, 3, 2)).toBeCloseTo(HUD_SIZE_K[3] / HUD_SIZE_K[2]);
  });
  it('stays readable on a phone that chose the big screen, whatever the sizes', () => {
    for (const text of [1, 2, 3] as const) for (const bars of [1, 2, 3] as const) {
      expect(19 * hudUnitPx(390, text, bars)).toBeGreaterThan(11); // The smallest text.
    }
  });
  it('matches the styles that use it', () => {
    const panels = readFileSync('src/lib/ui/gamePanel.css', 'utf8'), tv = readFileSync('src/lib/tv/tv.css', 'utf8');
    for (const width of Object.values(PAGE_UNITS)) expect(panels).toContain(`calc(100vw / ${width})`);
    expect(tv).toContain(`--hud-u:max(${String(HUD_UNIT_MIN).slice(1)}px,var(--gp-u) * var(--hud-k,1.5) / 1.5)`);
  });
  it('parses saved values, starting small (#909)', () => {
    expect([null, '1', '2', '3', 'x'].map(parseHudSize)).toEqual([1, 1, 2, 3, 1]);
  });
});
