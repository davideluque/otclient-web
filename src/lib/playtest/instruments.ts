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

/** One confirmed step of another creature, as the renderer timed its glide. */
export interface CreatureStep {
  id: number;
  /** Arrival time of the move (performance.now()). */
  at: number;
  /** Glide duration the renderer computed for this step. */
  stepMs: number;
  speed: number;
  /** Ground speed of the tile left (what the client uses) and entered (what the server uses). */
  groundFrom: number;
  groundTo: number;
  diagonal: boolean;
  /** Buffered samples still waiting to play behind the render delay. */
  queued: number;
}

/** A glide cut below this share of its computed duration counts as too fast. */
export const FASTWALK_RATIO = 0.7;
/** At most one outlier event per this long; the rest are counted. */
export const FASTWALK_GAP_MS = 2000;
const FASTWALK_MAX_CREATURES = 64;

/**
 * #451: a forward glide plays over its computed duration unless the next
 * move arrives first and cuts it (forwardStateAt). Emits a step whose
 * glide was cut below FASTWALK_RATIO, with the numbers that separate a
 * wrong formula (interval steady but short) from a delivery burst.
 */
export function createFastwalkTracker(emit: (data: PlaytestData) => void): { step(s: CreatureStep): void } {
  const last = new Map<number, { s: CreatureStep; streak: number }>();
  let lastEmit = -Infinity;
  let suppressed = 0;
  return {
    step(s) {
      const prev = last.get(s.id);
      let streak = 0;
      if (prev) {
        const intervalMs = s.at - prev.s.at;
        const playedMs = Math.min(prev.s.stepMs, intervalMs);
        if (playedMs < prev.s.stepMs * FASTWALK_RATIO) {
          streak = prev.streak + 1;
          if (s.at - lastEmit >= FASTWALK_GAP_MS) {
            emit({
              stepMs: prev.s.stepMs, playedMs, intervalMs, ratio: playedMs / prev.s.stepMs,
              speed: prev.s.speed, groundFrom: prev.s.groundFrom, groundTo: prev.s.groundTo,
              diagonal: prev.s.diagonal, streak, queued: s.queued, suppressed,
            });
            lastEmit = s.at;
            suppressed = 0;
          } else {
            suppressed++;
          }
        }
      }
      last.delete(s.id);
      last.set(s.id, { s, streak });
      if (last.size > FASTWALK_MAX_CREATURES) last.delete(last.keys().next().value as number);
    },
  };
}

/** One screen cell of the visible region, relative to the player. */
export interface ViewCell {
  dx: number;
  dy: number;
  /** Some drawn floor paints a tile here. */
  painted: boolean;
  /** Some drawn floor has a tile with items here in the world model. */
  known: boolean;
}

/**
 * #454: black cells split by cause. `unpainted` cells have a tile in the
 * world that no floor drew (a client repaint bug); `missing` cells have
 * no tile at all (never received, or real void such as cave rock).
 */
export function summarizeBlack(cells: Iterable<ViewCell>): PlaytestData {
  const out = { unpainted: 0, missing: 0 };
  const box = { u: [99, -99, 99, -99], m: [99, -99, 99, -99] };
  for (const c of cells) {
    if (c.painted) continue;
    const k = c.known ? 'u' : 'm';
    out[c.known ? 'unpainted' : 'missing']++;
    const b = box[k];
    b[0] = Math.min(b[0], c.dx); b[1] = Math.max(b[1], c.dx);
    b[2] = Math.min(b[2], c.dy); b[3] = Math.max(b[3], c.dy);
  }
  const data: PlaytestData = { ...out };
  for (const [k, n] of [['u', out.unpainted], ['m', out.missing]] as const) {
    if (n === 0) continue;
    const [x1, x2, y1, y2] = box[k];
    Object.assign(data, { [`${k}MinDx`]: x1, [`${k}MaxDx`]: x2, [`${k}MinDy`]: y1, [`${k}MaxDy`]: y2 });
  }
  return data;
}
