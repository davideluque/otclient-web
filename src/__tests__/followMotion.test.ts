import { describe, expect, it } from 'vitest';
import {
  confirmSelfMoves, createPrewalk, prewalkStateAt, settlePrewalk,
} from '../lib/render/motion/prewalk';
import {
  RENDER_DELAY_MS, STEP_GLIDE_DEFAULT_MS, appendPlaybackSample, playbackStateAt,
} from '../lib/render/motion/playout';
import type { PlaybackSample } from '../lib/render/motion/types';

const FRAME_MS = 1000 / 60;

/**
 * Follow / chase: the server walks the player (no client sends) one tile
 * every stepMs. Mirrors the renderer's per-frame self pass — reconcile
 * the new self step, settle, then draw the prediction chain or fall back
 * to the playout buffer — and samples the rendered x every frame.
 */
function simulateFollow(steps: number, stepMs: number, firstAt = 1000): { xs: Array<{ t: number; x: number }> } {
  const pw = createPrewalk();
  const playout = { samples: [{ x: 100, y: 200, z: 7, at: 0 }] as PlaybackSample[], cadence: STEP_GLIDE_DEFAULT_MS };
  let pos = { x: 100, y: 200, z: 7 };
  let sent = 0;
  const xs: Array<{ t: number; x: number }> = [];
  for (let now = 0; now < firstAt + (steps + 2) * stepMs; now += FRAME_MS) {
    if (sent < steps && now >= firstAt + sent * stepMs) {
      const from = pos;
      pos = { x: pos.x + 1, y: pos.y, z: pos.z };
      sent++;
      appendPlaybackSample(playout, { ...pos, at: now }, stepMs);
      confirmSelfMoves(pw, 1, pos, now, { from, stepMs });
    }
    settlePrewalk(pw, now, RENDER_DELAY_MS);
    const s = prewalkStateAt(pw, now) ?? playbackStateAt(playout.samples, playout.cadence, now - RENDER_DELAY_MS);
    xs.push({ t: now, x: s.x });
  }
  return { xs };
}

/** Longest time the rendered x stood still between leaving the start tile and reaching the end. */
function longestStall(xs: Array<{ t: number; x: number }>, startX: number, endX: number): number {
  let stall = 0;
  let stillSince: number | null = null;
  for (let i = 1; i < xs.length; i++) {
    const { t, x } = xs[i];
    if (x <= startX || x >= endX) { stillSince = null; continue; }
    if (x === xs[i - 1].x) {
      stillSince ??= xs[i - 1].t;
      stall = Math.max(stall, t - stillSince);
    } else {
      stillSince = null;
    }
  }
  return stall;
}

describe('server-driven self steps (follow / chase, no client sends)', () => {
  it('glide continuously at the step duration instead of step–pause–step', () => {
    const stepMs = 400;
    const steps = 8;
    const { xs } = simulateFollow(steps, stepMs);
    const leave = xs.find((s) => s.x > 100)!.t;
    const arrive = xs.find((s) => s.x >= 100 + steps)!.t;
    // No stall longer than about one frame anywhere along the walk.
    expect(longestStall(xs, 100, 100 + steps)).toBeLessThanOrEqual(FRAME_MS + 1);
    // The walk takes about steps × stepMs, not steps × the render delay plus waits.
    expect(arrive - leave).toBeGreaterThanOrEqual(steps * stepMs - 2 * FRAME_MS);
    expect(arrive - leave).toBeLessThanOrEqual(steps * stepMs + 2 * FRAME_MS);
  });

  it('stays continuous for a slow level-1 pace too', () => {
    const { xs } = simulateFollow(5, 680);
    expect(longestStall(xs, 100, 105)).toBeLessThanOrEqual(FRAME_MS + 1);
  });

  it('rests on the final tile and hands off to the playout buffer without a jump', () => {
    const { xs } = simulateFollow(3, 400);
    const last = xs[xs.length - 1];
    expect(last.x).toBe(103);
    for (let i = 1; i < xs.length; i++) expect(xs[i].x).toBeGreaterThanOrEqual(xs[i - 1].x);
  });
});
