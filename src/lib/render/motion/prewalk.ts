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
 * will actually take (the ground of the tile entered over the player's
 * speed, Creature::getStepDuration), and the confirmation merely
 * validates it afterwards.
 *
 * Timing model (#450). Steps live on the SEND clock: a move sent from rest
 * at `t` starts at `t` (the server walks it on arrival, one way later,
 * and every later arrival is shifted by the same one-way delay). The
 * server announces a step when it STARTS it, so a confirmation landing at
 * `now` says the step began at `now − round trip` on this clock — not
 * that it finished.
 *
 * Only one row of the map is spare beyond the edge, so the picture may be
 * one tile ahead of the server's last answer at most (#1192, #1223). With a
 * round trip longer than a step the answers come later than that: the picture
 * then keeps a clock of its own (`shown`), later than the server's by what is
 * missing. The first glide is stretched to win that time and the ones after
 * it run at the server's pace. Up to that delay both clocks are the same.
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

/**
 * How far behind the server a predicted glide may start before a
 * confirmation pulls it in. Confirmations that arrive faster than the
 * round-trip estimate read as lag, so this absorbs ordinary jitter.
 */
export const PREWALK_LAG_TOLERANCE_MS = 40;

/** Jamera's scheduler floor: a move queued in a step's last 50 ms waits 50 ms. */
const SCHEDULER_MIN_MS = 50;

/** From-rest round trips kept for the estimate (the smallest wins). */
const RTT_SAMPLES = 8;
/** Answers kept: a line that gets slower or faster is known again within a few tiles. */
const ANSWER_SAMPLES = 6;

/** The picture reaches a tile this much after the answer that it needs is expected: two frames for an uneven line. */
const ANSWER_SPARE_MS = 32;
/** A single hiccup must not stretch the next first step for seconds. */
const ANSWER_MAX_MS = 600;
/** Behind the server's clock, a glide takes this part of its time at least: catching up must not look like a dash. */
const CATCH_UP_PACE = 0.85;

/** A step from rest shows how slow the line is now: answers this much later than it were something else. */
const UNEVEN_LINE_MS = 100;
/** A tile takes this much longer than predicted: the character has become slower meanwhile. */
const SLOWED = 1.1;

/** A step the server did not take is undone in one go up to here. Further out, as on a slow line, the picture glides back. */
const JUMP_BACK_TILES = 0.25;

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
  /** When the server begins the step, on the send clock. */
  startAt: number;
  /** Expected duration of the step on the server. */
  stepMs: number;
  /** When the picture walks it, where it has to wait for the server's answers. */
  shown?: { startAt: number; stepMs: number };
  /** The server echoed this step back (0x65–0x68 row update landed). */
  confirmed: boolean;
  /** Sent from rest (started at its send): its confirmation times a round trip. */
  fromRest?: boolean;
}

export interface PrewalkState {
  /** Oldest first. Contiguous: each step starts where the previous ends. */
  steps: PrewalkStep[];
  /** Arrival time of the newest confirmation — times the playout handoff. */
  lastConfirmedAt: number;
  /** The chain came from a 0x64 route rather than per-step sends. */
  fromRoute: boolean;
  /** Recent send→confirmation times of steps sent from rest, newest last. */
  roundTrips: number[];
  /** How long after their start the last steps were confirmed, from rest or not, newest last. */
  answers: number[];
  /** The last step takes the server longer than predicted (the character was slowed): it is busy until then, on the send clock. */
  busyUntil: number;
}

export function createPrewalk(): PrewalkState {
  return { steps: [], lastConfirmedAt: 0, fromRoute: false, roundTrips: [], answers: [], busyUntil: -Infinity };
}

/**
 * The round trip used to date a confirmation, or undefined before the
 * first step from rest confirmed. The smallest recent sample: a slow
 * outlier would date steps too early and pull glides in for nothing,
 * while a fast one only lets a real lag go uncorrected.
 */
export function prewalkRoundTrip(pw: PrewalkState): number | undefined {
  return pw.roundTrips.length > 0 ? Math.min(...pw.roundTrips) : undefined;
}

const glideStart = (s: PrewalkStep): number => (s.shown ?? s).startAt;
const glideEnd = (s: PrewalkStep): number => (s.shown ?? s).startAt + (s.shown ?? s).stepMs;

/** How long an answer takes when the line is slow: the second longest of the last ones, as one alone may be a hiccup. */
function slowAnswer(pw: PrewalkState): number {
  const longest = [...pw.answers].sort((a, b) => b - a);
  return Math.min(longest[1] ?? longest[0] ?? 0, ANSWER_MAX_MS);
}

/**
 * Plans the glides from step `index` on. Each ends when the server is done
 * with the step, or when its answer is there if that is later. `notBefore`:
 * the picture stood waiting until now.
 */
function planGlides(pw: PrewalkState, index: number, notBefore = -Infinity): void {
  const answer = slowAnswer(pw) + ANSWER_SPARE_MS;
  for (let i = Math.max(index, 0); i < pw.steps.length; i++) {
    const s = pw.steps[i], before = pw.steps[i - 1];
    const startAt = Math.max(s.startAt, before ? glideEnd(before) : -Infinity, i === index ? notBefore : -Infinity);
    const end = Math.max(s.startAt + Math.max(s.stepMs, answer), startAt + s.stepMs * CATCH_UP_PACE);
    if (startAt === s.startAt && end === s.startAt + s.stepMs) delete s.shown;
    else s.shown = { startAt, stepMs: end - startAt };
  }
}

/** The step in the picture at `now`. One whose predecessor the server has not answered yet waits at the edge of its tile. */
function shownStep(pw: PrewalkState, now: number): PrewalkStep | undefined {
  let i = 0;
  while (i + 1 < pw.steps.length && pw.steps[i].confirmed && glideStart(pw.steps[i + 1]) <= now) i++;
  return pw.steps[i];
}

/** Drop the chain. The round-trip estimate outlives it: it describes the link. */
export function flushPrewalk(pw: PrewalkState): void {
  pw.steps.length = 0;
  pw.fromRoute = false;
}

/**
 * The server cancelled a walk (0xB5): drop the predictions it has not
 * confirmed. Confirmed steps happened on the server and keep gliding.
 */
export function cancelPrewalk(pw: PrewalkState, now: number): void {
  const s = shownStep(pw, now), at = prewalkStateAt(pw, now);
  if (s && at && !s.confirmed && Math.max(Math.abs(at.x - s.fromX), Math.abs(at.y - s.fromY)) > JUMP_BACK_TILES) {
    pw.steps = [{
      fromX: s.fromX, fromY: s.fromY, glideFrom: { x: at.x, y: at.y }, toX: s.fromX, toY: s.fromY, z: s.z,
      startAt: now, stepMs: 0, shown: { startAt: now, stepMs: PREWALK_CATCHUP_MS }, confirmed: true,
    }];
    pw.fromRoute = false;
    pw.lastConfirmedAt = now;
    return;
  }
  const kept = pw.steps.filter((s) => s.confirmed);
  if (kept.length === 0) {
    flushPrewalk(pw);
    return;
  }
  pw.steps.length = 0;
  pw.steps.push(...kept);
}

/** The tile the server has begun to walk to by the time something sent now arrives, or null when nothing is predicted. */
export function prewalkServerTile(pw: PrewalkState, now: number): { x: number; y: number } | null {
  const begun = pw.steps.filter((s) => s.startAt <= now).pop();
  return begun ? { x: begun.toX, y: begun.toY } : null;
}

export function stepDestination(from: { x: number; y: number; z: number }, dir: WalkDirection) {
  const { dx, dy } = DIR_DELTA[dir];
  return { x: from.x + dx, y: from.y + dy, z: from.z };
}

/**
 * A manual walk during a predicted route: the server drops the route
 * and walks from its current tile, so the unconfirmed route tail is no
 * longer where the character goes. Keep the confirmed steps and the one
 * the server has begun — they're still playing out, and a manual step
 * chains smoothly off the last one (review catch on #305);
 * dropping them too would snap back to the delayed playout buffer.
 * Also for a manual walk that is not drawn itself, because it leads
 * into something solid (#849): the route ends on the server all the same.
 */
export function leaveRoute(pw: PrewalkState, now: number): void {
  if (!pw.fromRoute) return;
  pw.steps = pw.steps.filter((s) => s.confirmed || s.startAt <= now);
  pw.fromRoute = false;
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
  leaveRoute(pw, now);
  pruneFinishedConfirmed(pw, now);
  if (pw.steps.filter((s) => !s.confirmed).length >= PREWALK_MAX_PENDING) return;
  const last = pw.steps[pw.steps.length - 1];
  const fromX = last ? last.toX : anchor.x;
  const fromY = last ? last.toY : anchor.y;
  const z = last ? last.z : anchor.z;
  const { dx, dy } = DIR_DELTA[dir];
  // A move reaching the server mid-step waits for the step to end
  // (Game::playerMove → setNextWalkTask): a diagonal 1.5× the remainder
  // (Creature::getWalkDelay), and never less than the scheduler's 50 ms.
  // The remainder at arrival equals the remainder at send on this clock.
  const remaining = last ? last.startAt + last.stepMs - now : 0;
  const wait = remaining > 0
    ? Math.max(SCHEDULER_MIN_MS, remaining * (dx !== 0 && dy !== 0 ? DIAGONAL_WAIT_FACTOR : 1))
    : 0;
  pw.steps.push({
    fromX,
    fromY,
    toX: fromX + dx,
    toY: fromY + dy,
    z,
    startAt: now + wait,
    stepMs,
    confirmed: false,
    fromRest: wait === 0 && !pw.steps.some((s) => !s.confirmed),
  });
  planGlides(pw, pw.steps.length - 1);
}

/**
 * Predict an entire tap-to-walk route (one 0x64 packet — the server
 * walks every step itself, so unlike held-direction walking there are
 * no per-step sends to predict from; the route is all the evidence
 * there will be). Replaces the current chain the way the server
 * replaces its current walk. The pending cap doesn't apply: the whole
 * route is legitimately outstanding server-side, and a mispredicted
 * tail flushes at the first disagreeing confirmation like any other
 * mismatch. Step durations come per tile from `stepMsInto` — the ground
 * of the tile each step enters, as the server charges it.
 */
export function beginRoute(
  pw: PrewalkState,
  anchor: { x: number; y: number; z: number },
  route: ReadonlyArray<WalkDirection>,
  now: number,
  stepMsInto: (to: { x: number; y: number; z: number }, diagonal: boolean) => number,
): void {
  // The server takes no step back that it has begun, confirmed or not
  // (#1130), and a glide has to finish, or the camera would snap onto its
  // tile (#688 review). The route continues from it once it ends.
  pw.steps = pw.steps.filter((s) => s.confirmed ? glideEnd(s) > now : s.startAt <= now);
  const first = pw.steps.length;
  const last = pw.steps[pw.steps.length - 1];
  pw.fromRoute = true;
  let from = last ? { x: last.toX, y: last.toY, z: last.z } : anchor;
  let startAt = last ? Math.max(now, last.startAt + last.stepMs) : now;
  for (const dir of route) {
    const { dx, dy } = DIR_DELTA[dir];
    const diagonal = dx !== 0 && dy !== 0;
    const stepMs = stepMsInto({ x: from.x + dx, y: from.y + dy, z: from.z }, diagonal);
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
  planGlides(pw, first);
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
 * with. `takesMs`: how long the step takes by what is known now. Returns
 * whether the prediction matched.
 */
export function confirmStep(
  pw: PrewalkState,
  pos: { x: number; y: number; z: number },
  now: number,
  takesMs?: number,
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
  // Time that the server was still busy with a slowed step is not the line's.
  const answer = now - Math.max(step.startAt, pw.busyUntil), late = pw.busyUntil > step.startAt;
  if (!step.glideFrom) pw.answers = [...pw.answers, answer].slice(-ANSWER_SAMPLES);
  if (step.fromRest && !late) pw.answers = pw.answers.filter((a) => a <= answer + UNEVEN_LINE_MS);
  if (step.fromRest && !step.glideFrom) {
    if (!late) pw.roundTrips = [...pw.roundTrips, answer].slice(-RTT_SAMPLES);
  } else {
    pullInLaggingGlide(pw, step, now);
  }
  const way = prewalkRoundTrip(pw);
  pw.busyUntil = way !== undefined && takesMs !== undefined && (late || takesMs > step.stepMs * SLOWED) ? now - way + takesMs : -Infinity;
  // The answer came later than planned, and the picture has been waiting for it at the edge of the tile.
  const next = pw.steps.indexOf(step) + 1;
  if (next < pw.steps.length && glideStart(pw.steps[next]) < now) planGlides(pw, next, now);
  confirmObserver?.('match');
  return true;
}

/**
 * Drift correction. A confirmation dates the server's START of this step:
 * `now − round trip` on the send clock. A predicted glide that starts
 * well after that was chained behind an overestimated duration (a haste
 * the prediction missed) — and because every later step chains on this
 * one's end, the error would compound until the character walked seconds
 * behind the world, then snapped. Pull the glide in by the lag instead:
 * keep the currently rendered position fixed (same interpolation fraction
 * at `now`), end the glide that much sooner (never inside the catch-up
 * window), and shift the chained steps up by the time saved. A glide
 * that starts on time is left alone, however long it is: the server
 * holds the tile for that whole duration (#450). Without a round trip
 * measured yet nothing is corrected.
 */
function pullInLaggingGlide(pw: PrewalkState, step: PrewalkStep, now: number): void {
  const rtt = prewalkRoundTrip(pw);
  if (rtt === undefined) return;
  const serverStart = now - rtt;
  const lag = step.startAt - serverStart;
  if (lag <= PREWALK_LAG_TOLERANCE_MS) return; // on time — the healthy case
  const index = pw.steps.indexOf(step);
  if (pw.steps.some((s) => s.shown)) {
    // The picture is on a clock of its own. The same there: what is still on screen ends soon, the rest is planned again.
    const behind = pw.steps.slice(0, index).filter((s) => glideEnd(s) > now);
    let t = now;
    for (const s of behind) {
      s.shown ??= { startAt: s.startAt, stepMs: s.stepMs };
      t = retimeGlide(s.shown, now, t, Math.min(glideEnd(s), t + PREWALK_CATCHUP_MS / behind.length));
    }
    const running = glideStart(step) < now;
    if (running) step.shown ??= { startAt: step.startAt, stepMs: step.stepMs };
    for (const s of pw.steps.slice(index)) s.startAt -= lag;
    if (running && step.shown) {
      const end = Math.max(step.startAt + Math.max(step.stepMs, slowAnswer(pw) + ANSWER_SPARE_MS), t + PREWALK_CATCHUP_MS);
      if (end < glideEnd(step)) retimeGlide(step.shown, now, t, end);
    }
    planGlides(pw, running ? index + 1 : index, t);
    return;
  }
  const oldEnd = step.startAt + step.stepMs;
  // Glides before this step still on screen (a slow effect that ended
  // mid-step left them too long) finish first, sharing the catch-up
  // window; otherwise the camera would wait them out and fall tiles
  // behind (#688 review).
  const behind = pw.steps.slice(0, index).filter((s) => s.startAt + s.stepMs > now);
  let t = now;
  for (const s of behind) {
    // Only ever sooner: a glide already ending inside its share keeps its
    // end, or it would run past the next glide's start and jump (#688).
    t = retimeGlide(s, now, t, Math.min(s.startAt + s.stepMs, t + PREWALK_CATCHUP_MS / behind.length));
  }
  // This step then runs to the server's end, never inside the window.
  const targetEnd = Math.max(serverStart + step.stepMs, Math.max(now, t) + PREWALK_CATCHUP_MS);
  if (targetEnd >= oldEnd) return;
  retimeGlide(step, now, t, targetEnd);
  const shift = oldEnd - targetEnd;
  for (let k = index + 1; k < pw.steps.length; k++) {
    pw.steps[k].startAt -= shift;
  }
}

/**
 * End a glide at `end`. One already running keeps its interpolation
 * fraction at `now`, so the character does not jump; one not yet started
 * begins at `from` (where the glide before it now ends). Returns `end`.
 */
function retimeGlide(s: { startAt: number; stepMs: number }, now: number, from: number, end: number): number {
  if (now > s.startAt) {
    // u < 1 because the glide is still running at `now`.
    const u = (now - s.startAt) / s.stepMs;
    s.startAt = (now - u * end) / (1 - u);
  } else {
    s.startAt = Math.min(s.startAt, Math.max(from, now));
  }
  s.stepMs = end - s.startAt;
  return end;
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
    if (!confirmStep(pw, pos, now, k === count - 1 ? server?.stepMs : undefined)) return;
  }
}

/**
 * The renderer's per-frame reconciliation: `delta` new self steps since
 * the last frame, from `prev` to `pos`. Steps confirm or glide; a move
 * without a step (a teleport or a floor-change resync, i.e. a full map
 * description) flushes, since no prediction describes the new place.
 */
export function reconcileSelfMoves(
  pw: PrewalkState,
  prev: { x: number; y: number; z: number },
  pos: { x: number; y: number; z: number },
  delta: number,
  now: number,
  stepMsInto: (to: { x: number; y: number; z: number }, diagonal: boolean) => number,
): void {
  if (delta > 0) {
    const diagonal = pos.x !== prev.x && pos.y !== prev.y;
    confirmSelfMoves(pw, delta, pos, now, { from: prev, stepMs: stepMsInto(pos, diagonal) });
  } else if (pos.x !== prev.x || pos.y !== prev.y || pos.z !== prev.z) {
    flushPrewalk(pw);
  } else {
    noticeSlowed(pw, now, stepMsInto);
  }
}

/** The character has become slower in the middle of a step: the server is busy with it for longer than predicted. */
function noticeSlowed(pw: PrewalkState, now: number, stepMsInto: (to: { x: number; y: number; z: number }, diagonal: boolean) => number): void {
  const last = pw.steps[pw.steps.length - 1];
  if (!last?.confirmed || last.glideFrom || now > last.startAt + last.stepMs) return;
  const takesMs = stepMsInto({ x: last.toX, y: last.toY, z: last.z }, last.toX !== last.fromX && last.toY !== last.fromY);
  if (takesMs > last.stepMs * SLOWED) pw.busyUntil = Math.max(pw.busyUntil, last.startAt + takesMs);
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
      cancelPrewalk(pw, now);
      confirmObserver?.('expire');
    }
    return;
  }
  const last = pw.steps[pw.steps.length - 1];
  if (now >= Math.max(glideEnd(last), pw.lastConfirmedAt) + handoffDelayMs) flushPrewalk(pw);
}

/**
 * Predicted render state at wall-clock `now` (prediction renders live,
 * not on the delayed playout timeline), or null when nothing is
 * predicted and the caller should fall back to the playout buffer.
 */
export function prewalkStateAt(pw: PrewalkState, now: number): PlaybackState | null {
  const s = shownStep(pw, now);
  if (!s) return null;
  const { startAt, stepMs } = s.shown ?? s;
  const fromX = s.glideFrom?.x ?? s.fromX;
  const fromY = s.glideFrom?.y ?? s.fromY;
  if (now < startAt) return { x: fromX, y: fromY, moving: false };
  // Degenerate duration (nothing produces one today, but the module is
  // generic): treat as an instant step rather than dividing by zero.
  if (stepMs <= 0) return { x: s.toX, y: s.toY, moving: false };
  const u = (now - startAt) / stepMs;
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
export function prewalkContinuation(pw: PrewalkState, now: number): { x: number; y: number; z: number } | null {
  const steps = pw.fromRoute ? pw.steps.filter((s) => s.confirmed || s.startAt <= now) : pw.steps;
  const last = steps[steps.length - 1];
  return last ? { x: last.toX, y: last.toY, z: last.z } : null;
}

export function prewalkActiveStep(pw: PrewalkState, now: number): PrewalkStep | null {
  const s = shownStep(pw, now);
  return s && now >= glideStart(s) && now < glideEnd(s) ? s : null;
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
    && now >= glideEnd(pw.steps[0])
  ) {
    pw.steps.shift();
  }
}
