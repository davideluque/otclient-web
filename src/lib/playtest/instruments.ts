/**
 * Pure measurement helpers behind the playtest checks. No DOM, no world:
 * session.ts feeds them and forwards what they emit to the recorder.
 */
import type { PlaytestData } from './recorder';

const DIR_LABELS = ['n', 'e', 's', 'w'] as const;

/** A press is over once input has been released this long (> the 800 ms walk timeout). */
export const TAP_SETTLE_MS = 1000;

export interface TapTrackerOptions {
  /** Confirmed self steps so far (world.selfSteps). */
  steps: () => number;
  emit: (data: PlaytestData) => void;
}

export interface TapTracker {
  /** Called on every walk-controller tick with the held direction. */
  sample(dir: number | null, source: string, now: number): void;
  /** A walk packet left. */
  sent(): void;
}

/**
 * One event per press (a direction going down, or changing while held):
 * how long it was held, how many moves the client sent and how many steps
 * the server confirmed until the next press — or until input has been
 * released long enough for any queued step to land.
 */
export function createTapTracker(opts: TapTrackerOptions): TapTracker {
  let press: { dir: number; source: string; start: number; end: number | null; sends: number; steps0: number } | null = null;
  let held: number | null = null;

  const finish = (): void => {
    if (!press) return;
    opts.emit({
      dir: DIR_LABELS[press.dir] ?? String(press.dir),
      source: press.source,
      holdMs: Math.round((press.end ?? press.start) - press.start),
      sends: press.sends,
      steps: opts.steps() - press.steps0,
    });
    press = null;
  };

  return {
    sample(dir, source, now) {
      if (dir !== null && dir !== held) {
        finish();
        press = { dir, source, start: now, end: null, sends: 0, steps0: opts.steps() };
      } else if (dir === null && held !== null && press && press.end === null) {
        press.end = now;
      }
      held = dir;
      if (press && press.end !== null && now - press.end >= TAP_SETTLE_MS) finish();
    },
    sent() {
      if (press) press.sends++;
    },
  };
}

/** Nearest-rank percentile of an unsorted sample; 0 when empty. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export interface FrameSummary {
  fps: number;
  frameP50: number;
  frameP90: number;
  frameMax: number;
}

/** Frame deltas (ms) collected over `windowMs` of wall time. */
export function summarizeFrames(deltas: readonly number[], windowMs: number): FrameSummary {
  return {
    fps: windowMs > 0 ? Math.round((deltas.length * 1000) / windowMs) : 0,
    frameP50: Math.round(percentile(deltas, 50) * 10) / 10,
    frameP90: Math.round(percentile(deltas, 90) * 10) / 10,
    frameMax: Math.round(Math.max(0, ...deltas) * 10) / 10,
  };
}

/** Offsets of each Battle entry from the player. */
export interface BattleOffset { dx: number; dy: number; dz: number }

/** 7.6 sends an 18x14 map: 8 west / 9 east, 6 north / 7 south of the player. */
export const BATTLE_MAX_DX = 9;
export const BATTLE_MAX_DY = 7;

export function summarizeBattle(entries: readonly BattleOffset[]): PlaytestData {
  let maxDx = 0;
  let maxDy = 0;
  let offFloor = 0;
  let outOfRange = 0;
  for (const e of entries) {
    const ax = Math.abs(e.dx);
    const ay = Math.abs(e.dy);
    maxDx = Math.max(maxDx, ax);
    maxDy = Math.max(maxDy, ay);
    if (e.dz !== 0) offFloor++;
    if (ax > BATTLE_MAX_DX || ay > BATTLE_MAX_DY) outOfRange++;
  }
  return { entries: entries.length, maxDx, maxDy, maxDist: Math.max(maxDx, maxDy), offFloor, outOfRange };
}
