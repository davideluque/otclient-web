import { directionFromStepDelta } from '../../player';
import type { PlaybackSample, PlaybackState } from './types';
import { STEP_GLIDE_DEFAULT_MS, appendPlaybackSample, type PlaybackBuffer } from './playout';

/**
 * Bounds for a computed (speed-based) step duration. The ceiling covers
 * slow real cases — a rat (speed 134) going diagonally over grass takes
 * 3.4 s — while keeping a glitched speed/ground value from freezing a
 * creature mid-tile; the floor keeps an extreme haste from reading as a
 * teleport.
 */
export const FORWARD_STEP_MIN_MS = 100;
export const FORWARD_STEP_MAX_MS = 5000;

/** A step may wait this long at full pace: delivery jitter, not a creature behind schedule. */
export const QUEUE_SLACK_MS = 100;
/** Least share of its real time a step keeps while catching up: with one step waiting, and with more. */
export const CATCH_UP_PACE = 0.75;
export const CATCH_UP_PACE_FAR = 0.5;
/** Steps that may wait behind the one being drawn. A longer gap snaps to the newest tile. */
export const MAX_WAITING_STEPS = 3;

/**
 * The server's step duration, exactly (otserv Creature::getStepDuration):
 * integer 1000 × groundSpeed / creatureSpeed, times `diagonalCost` after
 * a diagonal (lastStepCost; CreatureProtocol.diagonalStepCost).
 * `groundSpeed` is the ground of the tile the step ENTERS — the creature
 * stands there while the server waits it out — and the wire speed is
 * already the server's clamped step speed. An unknown ground counts as
 * grass (150). Some servers round the straight step up to a multiple of
 * `beatMs` (CreatureProtocol.stepBeatMs).
 */
export function serverStepMs(creatureSpeed: number, groundSpeed: number, diagonal: boolean, diagonalCost = 2, beatMs = 1): number {
  if (creatureSpeed <= 0) return STEP_GLIDE_DEFAULT_MS;
  const ground = groundSpeed > 0 ? groundSpeed : 150;
  return Math.ceil(Math.floor((1000 * ground) / creatureSpeed) / beatMs) * beatMs * (diagonal ? diagonalCost : 1);
}

/**
 * serverStepMs bounded for rendering other creatures. This is the time a
 * creature really spends per tile, so it is the glide duration that
 * renders NPCs ambling and hasted players sprinting — the arrival
 * cadence can't say that (an NPC's think-pauses swamp it).
 */
export function expectedStepMs(creatureSpeed: number, groundSpeed: number, diagonal: boolean, diagonalCost = 2, beatMs = 1): number {
  if (creatureSpeed <= 0) return STEP_GLIDE_DEFAULT_MS;
  return Math.max(FORWARD_STEP_MIN_MS, Math.min(FORWARD_STEP_MAX_MS, serverStepMs(creatureSpeed, groundSpeed, diagonal, diagonalCost, beatMs)));
}

function isGlide(a: PlaybackSample, b: PlaybackSample): boolean {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  return b.z === a.z && dx <= 1 && dy <= 1 && dx + dy > 0;
}

const startOf = (s: PlaybackSample): number => s.startAt ?? s.at;

/**
 * appendPlaybackSample for a creature drawn with forwardStateAt. It also
 * gives the new sample its turn: a step starts when the one before it
 * has ended, however early its packet arrived. Packets that come late and
 * in a bunch, or a creature that is pushed mid-step, therefore play tile
 * by tile. Waiting steps are shortened until the creature is back on
 * schedule. Set once, on arrival: a glide on screen never changes speed.
 * A teleport drops the steps still waiting and takes no time itself.
 */
export function appendForwardSample(p: PlaybackBuffer, to: { x: number; y: number; z: number; at: number }, stepMs: number): void {
  const { samples } = p;
  const previous = samples[samples.length - 1];
  appendPlaybackSample(p, to, stepMs);
  const next = samples[samples.length - 1];
  if (!previous || next === previous || next.stepMs === undefined) return;
  if (!isGlide(previous, next)) {
    next.stepMs = 0;
    p.samples = samples.filter((s) => s === next || startOf(s) <= next.at);
    return;
  }
  const waiting = samples.filter((s) => s !== next && startOf(s) > next.at).length;
  if (waiting >= MAX_WAITING_STEPS) {
    samples.splice(0, samples.length, { x: next.x, y: next.y, z: next.z, at: next.at });
    return;
  }
  next.startAt = Math.max(next.at, startOf(previous) + (previous.stepMs ?? 0));
  const behind = next.startAt - next.at;
  if (behind <= QUEUE_SLACK_MS) return;
  const pace = waiting > 0 ? CATCH_UP_PACE_FAR : CATCH_UP_PACE;
  next.stepMs = Math.max(next.stepMs * pace, next.stepMs - behind);
}

/**
 * OTClient-style forward glide, used for every creature but self: the
 * step into sample `b` animates over [startAt, startAt + stepMs), i.e. the
 * creature leaves its old tile when the move packet plays and takes its
 * TRUE step duration to cross — an ambling NPC ambles instead of
 * standing then dashing the tile in RENDER_DELAY_MS. Only already-known
 * samples feed the glide, so nothing ever jumps retroactively; steps
 * that arrive early wait their turn (appendForwardSample). Discontinuities
 * snap at their own timestamp.
 */
export function forwardStateAt(
  samples: ReadonlyArray<PlaybackSample>,
  t: number,
): PlaybackState {
  if (samples.length === 0) return { x: 0, y: 0, moving: false };
  // Latest sample at or before t — the step currently animating.
  let i = samples.length - 1;
  while (i > 0 && startOf(samples[i]) > t) i--;
  const b = samples[i];
  if (i === 0 || t < startOf(b)) return { x: b.x, y: b.y, moving: false };
  const a = samples[i - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (b.stepMs === 0 || !isGlide(a, b)) return { x: b.x, y: b.y, moving: false };
  const u = Math.min(1, (t - startOf(b)) / (b.stepMs ?? STEP_GLIDE_DEFAULT_MS));
  const state: PlaybackState = { x: a.x + dx * u, y: a.y + dy * u, moving: u < 1 };
  // The server may turn the creature to its target while this step is still drawn: it turns when the step ends.
  if (state.moving) state.facing = directionFromStepDelta(dx, dy, 0);
  return state;
}
