import type { WalkDirection } from '../../net/common/types';
import type { PlaybackState, RenderPos } from './types';

/**
 * Client-side walk prediction for SELF (classic Tibia/OTClient pre-walk).
 *
 * The playout buffer renders confirmed motion RENDER_DELAY_MS in the past
 * and caps every glide at that delay, so a character whose real step
 * duration exceeds it (a low-level character walks ~680 ms/tile) slides
 * for 180 ms and then stands waiting for the next confirmation — the
 * step–pause–step stutter. Prediction removes the wait: the glide starts
 * the moment the walk packet leaves, over the step duration the server
 * will actually take (expectedStepMs), and the confirmation merely
 * validates it afterwards.
 *
 * The module is a pure state machine over timestamped predicted steps so
 * the timing rules are unit-testable. It never touches the world or the
 * network; the walk controller feeds sends in, the renderer samples
 * positions out, and anything unexpected — mismatched confirmation,
 * server push, floor change, cancel, timeout — flushes the whole chain
 * so rendering falls back to the server-confirmed playout buffer.
 */

/**
 * Most unconfirmed predictions in flight. Mirrors the walk controller's
 * MAX_OUTSTANDING: one step executing plus one banked server-side.
 */
export const PREWALK_MAX_PENDING = 2;

/**
 * How long past a predicted step's end to keep waiting for its
 * confirmation before writing the prediction off. Mirrors the walk
 * controller's step timeout: by then the send was rejected or lost.
 */
export const PREWALK_CONFIRM_GRACE_MS = 800;

/**
 * When a confirmation catches a predicted glide lagging (see
 * compressLaggingGlide), the remainder finishes within this window.
 */
export const PREWALK_CATCHUP_MS = 120;

/** Server delay factor for a diagonal requested mid-step (Creature::getWalkDelay). */
const DIAGONAL_WAIT_FACTOR = 1.5;

// Wire walk directions (0x64 route bytes and 0x65–0x68 moves share the
// encoding): 0–3 cardinals N/E/S/W, 4–7 diagonals NE/SE/SW/NW.
const DIR_DELTA: Record<WalkDirection, { dx: number; dy: number }> = {
  0: { dx: 0, dy: -1 },
  1: { dx: 1, dy: 0 },
  2: { dx: 0, dy: 1 },
  3: { dx: -1, dy: 0 },
  4: { dx: 1, dy: -1 },
  5: { dx: 1, dy: 1 },
  6: { dx: -1, dy: 1 },
  7: { dx: -1, dy: -1 },
};

export interface PrewalkStep {
  fromX: number;
  fromY: number;
  /** If the server replaced a banked move, reconcile from the on-screen position. */
  glideFrom?: RenderPos;
  toX: number;
  toY: number;
  z: number;
  /** When the glide into (toX, toY) begins. */
  startAt: number;
  /** Expected duration of the glide (the server's step duration). */
  stepMs: number;
  /** The server echoed this step back (0x65–0x68 row update landed). */
  confirmed: boolean;
}

export interface PrewalkState {
  /** Oldest first. Contiguous: each step starts where the previous ends. */
  steps: PrewalkStep[];
  /** Arrival time of the newest confirmation — times the playout handoff. */
  lastConfirmedAt: number;
  /** The chain came from a 0x64 route rather than per-step sends. */
  fromRoute: boolean;
}

export function createPrewalk(): PrewalkState {
  return { steps: [], lastConfirmedAt: 0, fromRoute: false };
}

export function flushPrewalk(pw: PrewalkState): void {
  pw.steps.length = 0;
  pw.fromRoute = false;
}

export function stepDestination(from: { x: number; y: number; z: number }, dir: WalkDirection) {
  const { dx, dy } = DIR_DELTA[dir];
  return { x: from.x + dx, y: from.y + dy, z: from.z };
}

/**
 * Predict the step a just-sent walk packet will cause. `anchor` is the
 * server-confirmed position, used only when the chain is empty; otherwise
 * the step continues from the previous prediction's target. Chained steps
 * begin when their predecessor's glide ends — while a direction is held
 * the sends run ahead of the steps (the controller banks one server-side),
 * and animating from send time would cross tiles faster than the server
 * walks them.
 */
export function beginStep(
  pw: PrewalkState,
  anchor: { x: number; y: number; z: number },
  dir: WalkDirection,
  now: number,
  stepMs: number,
): void {
  // A manual step during a predicted route: the server drops the route
  // and walks from its current tile, so the unconfirmed route tail is no
  // longer where this step continues from. Keep the confirmed steps —
  // they're guaranteed correct and still playing out, and the manual
  // step chains smoothly off the last one (review catch on #305);
  // dropping them too would snap back to the delayed playout buffer.
  if (pw.fromRoute) {
    pw.steps = pw.steps.filter((s) => s.confirmed);
    pw.fromRoute = false;
  }
  pruneFinishedConfirmed(pw, now);
  if (pw.steps.filter((s) => !s.confirmed).length >= PREWALK_MAX_PENDING) return;
  const last = pw.steps[pw.steps.length - 1];
  const fromX = last ? last.toX : anchor.x;
  const fromY = last ? last.toY : anchor.y;
  const z = last ? last.z : anchor.z;
  const { dx, dy } = DIR_DELTA[dir];
  // A diagonal requested mid-step waits 1.5× the step's remainder on the
  // server (Creature::getWalkDelay); a straight one waits it out exactly.
  const remaining = last ? Math.max(0, last.startAt + last.stepMs - now) : 0;
  pw.steps.push({
    fromX,
    fromY,
    toX: fromX + dx,
    toY: fromY + dy,
    z,
    startAt: now + remaining * (dx !== 0 && dy !== 0 ? DIAGONAL_WAIT_FACTOR : 1),
    stepMs,
    confirmed: false,
  });
}

/**
 * Predict an entire tap-to-walk route (one 0x64 packet — the server
 * walks every step itself, so unlike held-direction walking there are
 * no per-step sends to predict from; the route is all the evidence
 * there will be). Replaces the current chain the way the server
 * replaces its current walk. The pending cap doesn't apply: the whole
 * route is legitimately outstanding server-side, and a mispredicted
 * tail flushes at the first disagreeing confirmation like any other
 * mismatch. Step durations come per tile from `stepMsFrom` — ground
 * changes along the route change the pace.
 */
export function beginRoute(
  pw: PrewalkState,
  anchor: { x: number; y: number; z: number },
  route: ReadonlyArray<WalkDirection>,
  now: number,
  stepMsFrom: (from: { x: number; y: number; z: number }, diagonal: boolean) => number,
): void {
  flushPrewalk(pw);
  pw.fromRoute = true;
  let from = anchor;
  let startAt = now;
  for (const dir of route) {
    const { dx, dy } = DIR_DELTA[dir];
    const diagonal = dx !== 0 && dy !== 0;
    const stepMs = stepMsFrom(from, diagonal);
    pw.steps.push({
      fromX: from.x,
      fromY: from.y,
      toX: from.x + dx,
      toY: from.y + dy,
      z: from.z,
      startAt,
      stepMs,
      confirmed: false,
    });
    from = { x: from.x + dx, y: from.y + dy, z: from.z };
    startAt += stepMs;
  }
}

/**
 * 'glide': a one-tile disagreement reconciled by gliding instead of a flush.
 * 'expire': a predicted step the server never walked was dropped (snap back).
 */
export type ConfirmStepResult = 'match' | 'replaced' | 'glide' | 'flush' | 'expire';

let confirmObserver: ((result: ConfirmStepResult) => void) | null = null;

/** Playtest hook: observe how each confirmation was reconciled. Null clears. */
export function setConfirmStepObserver(observer: ((result: ConfirmStepResult) => void) | null): void {
  confirmObserver = observer;
}

/**
 * Attribute a self position change (world.selfSteps increment) to the
 * oldest pending prediction. A match keeps the animation running
 * untouched — the confirmation only marks the step safe. When a newer
 * direction replaces one queued move — or the server walked any one
 * tile from the pending step's origin — glide to the confirmed neighbour
 * from the current screen position. Other mismatches (server pushes,
 * floor changes or unexplained reroutes) flush the chain: the
 * playout buffer already renders those correctly, and a stale prediction
 * on top of them would show the player somewhere the server disagrees
 * with. Returns whether the prediction matched.
 */
export function confirmStep(
  pw: PrewalkState,
  pos: { x: number; y: number; z: number },
  now: number,
): boolean {
  const step = pw.steps.find((s) => !s.confirmed);
  if (!step || step.toX !== pos.x || step.toY !== pos.y || step.z !== pos.z) {
    // Jamera keeps only the newest premature move. If the newer held
    // direction won, it starts at the older pending move's origin. If the
    // older move already fired, its confirmation follows the ordinary path.
    const later = step && pw.steps[pw.steps.indexOf(step) + 1];
    const replaced = !!later && !later.confirmed && later.z === pos.z
      && pos.x === step.fromX + later.toX - later.fromX
      && pos.y === step.fromY + later.toY - later.fromY;
    // Otherwise the server still walked one tile from where the pending
    // step starts, in a direction the chain doesn't hold (a prediction
    // the server never walked sat in front of it). Same glide, if the
    // screen is within a tile and a half of it (#450).
    const rendered = step && prewalkStateAt(pw, now);
    const neighbour = !!rendered && Math.max(Math.abs(pos.x - step.fromX), Math.abs(pos.y - step.fromY)) === 1
      && Math.max(Math.abs(pos.x - rendered.x), Math.abs(pos.y - rendered.y)) <= 1.5;
    if (!pw.fromRoute && step && rendered && step.z === pos.z && (replaced || neighbour)) {
      pw.steps = [{
        fromX: step.fromX, fromY: step.fromY, glideFrom: { x: rendered.x, y: rendered.y },
        toX: pos.x, toY: pos.y, z: pos.z, startAt: now, stepMs: PREWALK_CATCHUP_MS, confirmed: true,
      }];
      pw.lastConfirmedAt = now;
      confirmObserver?.(replaced ? 'replaced' : 'glide');
      return true;
    }
    flushPrewalk(pw);
    confirmObserver?.('flush');
    return false;
  }
  step.confirmed = true;
  pw.lastConfirmedAt = now;
  compressLaggingGlide(pw, step, now);
  confirmObserver?.('match');
  return true;
}

/**
 * Drift correction. A confirmation means the server FINISHED this step;
 * a predicted glide still scheduled to run well past it was built from
 * an overestimated duration (wrong ground guess, a haste, a server
 * pacing quirk) — and because every later step chains on this one's
 * end, the error would compound until the character walked seconds
 * behind the world, then snapped. Compress the remainder instead: keep
 * the currently rendered position fixed (same interpolation fraction
 * at `now`), pull the glide's end in to a short catch-up window, and
 * shift the chained steps up by the time saved. Underestimated
 * durations need no counterpart — the chain rests at its tail and the
 * next send re-anchors to the send clock.
 */
function compressLaggingGlide(pw: PrewalkState, step: PrewalkStep, now: number): void {
  const end = step.startAt + step.stepMs;
  // A glide the confirmation beat entirely (delivery burst, chained
  // route tail) keeps its chained start — pulling it to `now` would
  // overlap the previous, still-running glide — and dashes the tile in
  // one window from there.
  const targetEnd = Math.max(now, step.startAt) + PREWALK_CATCHUP_MS;
  if (end <= targetEnd) return; // glide on time — the healthy case
  const shift = end - targetEnd;
  if (now > step.startAt) {
    // Mid-glide: solve startAt'/stepMs' so the interpolation fraction at
    // `now` is unchanged (the character must not jump) while the glide
    // ends at targetEnd. u < 1 because now < end.
    const u = (now - step.startAt) / step.stepMs;
    step.startAt = (now - u * targetEnd) / (1 - u);
  }
  step.stepMs = targetEnd - step.startAt;
  for (let k = pw.steps.indexOf(step) + 1; k < pw.steps.length; k++) {
    pw.steps[k].startAt -= shift;
  }
}

/**
 * Attribute a BATCH of self position changes to pending predictions —
 * several confirmations can land in one synchronous dispatch (Wi-Fi
 * delivery burst), and by the time the renderer observes the counter
 * only the final position survives. Intermediate steps are checked
 * against their own predicted targets (the batch collapsed the
 * evidence), the last against the world's actual position; any
 * shortfall or mismatch flushes.
 */
export function confirmSelfMoves(
  pw: PrewalkState,
  count: number,
  finalPos: { x: number; y: number; z: number },
  now: number,
  server?: ServerStep,
): void {
  for (let k = 0; k < count; k++) {
    const pending = pw.steps.find((s) => !s.confirmed);
    if (!pending) {
      if (!(count === 1 && server && followServerStep(pw, server, finalPos, now))) flushPrewalk(pw);
      return;
    }
    const pos = k === count - 1 ? finalPos : { x: pending.toX, y: pending.toY, z: pending.z };
    if (!confirmStep(pw, pos, now)) return;
  }
}

/** Where the server walked self from, and the step duration it will take there. */
export interface ServerStep {
  from: { x: number; y: number; z: number };
  stepMs: number;
}

let serverStepObserver: ((startAt: number, stepMs: number) => void) | null = null;

/** Playtest hook: each server-driven self glide as it starts. Null clears. */
export function setServerStepObserver(observer: ((startAt: number, stepMs: number) => void) | null): void {
  serverStepObserver = observer;
}

/**
 * A self step nothing predicted: the server walked the player itself
 * (follow, chase, a pushed route). The playout buffer would glide it in
 * RENDER_DELAY_MS and then stand until the next step — the one-tile-at-
 * a-time crawl while following. Glide it forward from the confirmation
 * over the server's step duration instead, like any other creature: the
 * next server step lands as this glide ends, so steps chain into one
 * walk. Starts from the screen position, so an early next step bends
 * the path instead of jumping. Same-floor single-tile steps only; false
 * means the caller flushes (teleports, floor changes).
 */
function followServerStep(
  pw: PrewalkState,
  server: ServerStep,
  pos: { x: number; y: number; z: number },
  now: number,
): boolean {
  const { from } = server;
  if (from.z !== pos.z || Math.max(Math.abs(pos.x - from.x), Math.abs(pos.y - from.y)) !== 1) return false;
  const rendered = prewalkStateAt(pw, now) ?? from;
  if (Math.max(Math.abs(pos.x - rendered.x), Math.abs(pos.y - rendered.y)) > 1.5) return false;
  const glideFrom = rendered.x !== from.x || rendered.y !== from.y ? { x: rendered.x, y: rendered.y } : undefined;
  pw.steps = [{
    fromX: from.x, fromY: from.y, glideFrom,
    toX: pos.x, toY: pos.y, z: pos.z, startAt: now, stepMs: server.stepMs, confirmed: true,
  }];
  pw.fromRoute = false;
  pw.lastConfirmedAt = now;
  serverStepObserver?.(now, server.stepMs);
  return true;
}

/**
 * Per-frame maintenance, called before sampling. Two jobs:
 *
 * - Expire: a pending step whose confirmation is PREWALK_CONFIRM_GRACE_MS
 *   overdue was rejected or lost — flush so rendering snaps back to the
 *   server's position (the walk controller times its pipeline out on the
 *   same clock).
 * - Hand off: once every step is confirmed and played out, keep resting
 *   on the final tile for `handoffDelayMs` (the render delay) past both
 *   the glide's end and the confirmation's arrival, then drop the chain.
 *   By then the playout buffer's delayed timeline has settled on the
 *   same tile, so the fallback swap is invisible.
 */
export function settlePrewalk(pw: PrewalkState, now: number, handoffDelayMs: number): void {
  pruneFinishedConfirmed(pw, now);
  if (pw.steps.length === 0) return;
  const pending = pw.steps.find((s) => !s.confirmed);
  if (pending) {
    if (now > pending.startAt + pending.stepMs + PREWALK_CONFIRM_GRACE_MS) {
      flushPrewalk(pw);
      confirmObserver?.('expire');
    }
    return;
  }
  const last = pw.steps[pw.steps.length - 1];
  const end = last.startAt + last.stepMs;
  if (now >= Math.max(end, pw.lastConfirmedAt) + handoffDelayMs) flushPrewalk(pw);
}

/**
 * Predicted render state at wall-clock `now` (prediction renders live,
 * not on the delayed playout timeline), or null when nothing is
 * predicted and the caller should fall back to the playout buffer.
 */
export function prewalkStateAt(pw: PrewalkState, now: number): PlaybackState | null {
  if (pw.steps.length === 0) return null;
  let i = pw.steps.length - 1;
  while (i > 0 && pw.steps[i].startAt > now) i--;
  const s = pw.steps[i];
  const fromX = s.glideFrom?.x ?? s.fromX;
  const fromY = s.glideFrom?.y ?? s.fromY;
  if (now < s.startAt) return { x: fromX, y: fromY, moving: false };
  // Degenerate duration (nothing produces one today, but the module is
  // generic): treat as an instant step rather than dividing by zero.
  if (s.stepMs <= 0) return { x: s.toX, y: s.toY, moving: false };
  const u = (now - s.startAt) / s.stepMs;
  if (u >= 1) return { x: s.toX, y: s.toY, moving: false };
  return {
    x: fromX + (s.toX - fromX) * u,
    y: fromY + (s.toY - fromY) * u,
    moving: true,
  };
}

/**
 * The step whose glide spans `now`, or null while resting (before the
 * first glide, between a finished chain and its handoff, or empty).
 * Callers derive the character's facing from it — the server only
 * turns the creature at confirmation, a step too late to look right.
 */
/**
 * The tile the NEXT predicted step will leave, or null when it leaves
 * the anchor. Mirrors beginStep's continuation rule — including the
 * route interrupt, where the unconfirmed tail is about to be dropped —
 * so callers computing the step's duration read the ground of the tile
 * the step actually departs from.
 */
export function prewalkContinuation(pw: PrewalkState): { x: number; y: number; z: number } | null {
  const steps = pw.fromRoute ? pw.steps.filter((s) => s.confirmed) : pw.steps;
  const last = steps[steps.length - 1];
  return last ? { x: last.toX, y: last.toY, z: last.z } : null;
}

export function prewalkActiveStep(pw: PrewalkState, now: number): PrewalkStep | null {
  if (pw.steps.length === 0) return null;
  let i = pw.steps.length - 1;
  while (i > 0 && pw.steps[i].startAt > now) i--;
  const s = pw.steps[i];
  if (now < s.startAt || now >= s.startAt + s.stepMs) return null;
  return s;
}

/**
 * Drop confirmed steps that finished animating, keeping at least one so
 * the chain remembers where it rests (and where the next step continues
 * from). Without this, a long held walk would hit PREWALK_MAX_PENDING's
 * companion bound — the array itself — and stall new predictions behind
 * fully-done ones.
 */
function pruneFinishedConfirmed(pw: PrewalkState, now: number): void {
  while (
    pw.steps.length > 1
    && pw.steps[0].confirmed
    && now >= pw.steps[0].startAt + pw.steps[0].stepMs
  ) {
    pw.steps.shift();
  }
}
