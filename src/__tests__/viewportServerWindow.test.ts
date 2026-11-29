import { describe, expect, it } from 'vitest';
import { computeCoverZoom, computeViewportZoom, visibleTileExtent } from '../lib/jamera/viewport';
import { HALF_W_LEFT, HALF_W_RIGHT, HALF_H_TOP, HALF_H_BOTTOM } from '../lib/render/region';
import type { PlayArea } from '../lib/safeArea';

// #454: the canvas is full-bleed but the zoom was fitted to the inset play
// area, so the margins showed columns the server never sends (black).
const inset = (w: number, h: number, l: number, t: number, r: number, b: number): PlayArea =>
  ({ x: l, y: t, width: w - l - r, height: h - t - b });

const CASES: [string, number, number, PlayArea][] = [
  // tv/setup.ts: 5% of each dimension on every side.
  ['LG TV 1280×720', 1280, 720, inset(1280, 720, 64, 36, 64, 36)],
  ['TV 1920×1080', 1920, 1080, inset(1920, 1080, 96, 54, 96, 54)],
  ['landscape phone, notch left', 844, 390, inset(844, 390, 47, 0, 0, 21)],
  ['landscape phone, notch right', 844, 390, inset(844, 390, 0, 0, 47, 21)],
  ['desktop 1920×1080', 1920, 1080, inset(1920, 1080, 0, 0, 0, 0)],
  ['desktop 5:4 1280×1024', 1280, 1024, inset(1280, 1024, 0, 0, 0, 0)],
];

describe('visible map stays inside the server window', () => {
  for (const [name, w, h, area] of CASES) {
    it(name, () => {
      const e = visibleTileExtent(w, h, area, computeViewportZoom(w, h, area));
      // Player tile spans ±0.5; the server sends HALF_* whole tiles beyond it.
      expect(e.left).toBeLessThanOrEqual(HALF_W_LEFT + 0.5 + 1e-9);
      expect(e.right).toBeLessThanOrEqual(HALF_W_RIGHT + 0.5 + 1e-9);
      expect(e.top).toBeLessThanOrEqual(HALF_H_TOP + 0.5 + 1e-9);
      expect(e.bottom).toBeLessThanOrEqual(HALF_H_BOTTOM + 0.5 + 1e-9);
    });
  }

  it('keeps the full-screen landscape zoom when nothing is inset', () => {
    expect(computeViewportZoom(1920, 1080, inset(1920, 1080, 0, 0, 0, 0))).toBeCloseTo(computeCoverZoom(1920, 1080), 9);
  });

  it('leaves the portrait field of view alone', () => {
    const area = inset(390, 844, 0, 47, 0, 34);
    expect(computeViewportZoom(390, 844, area)).toBeCloseTo(computeCoverZoom(area.width, area.height), 9);
  });
});
