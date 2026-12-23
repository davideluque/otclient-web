import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import { reportMetric } from './metrics';
import { telemetry } from './telemetry';
import type { GameWorld } from '../GameWorld';
import { stepDestination } from '../render/motion/prewalk';
import type { WalkDirection } from '../net/common/types';

/**
 * Server-confirmed stepping with ONE-STEP LOOKAHEAD. The server queues
 * exactly one premature move (Game::playerMove → setNextWalkTask), so
 * while a direction is held we keep one move banked server-side: the
 * step pipeline never waits a confirmation round-trip between tiles,
 * which removes receive-jitter (mobile Wi-Fi batching) from the walk
 * cadence entirely. Confirmations are attributed to outstanding sends
 * via the world's selfSteps counter — with two in flight, position
 * snapshots alone can't tell how many landed.
 *
 * Conservative per the Codex review: at most 2 outstanding (executing +
 * server-queued), and never a send while a move may still sit in the
 * server's queue — a newer move replaces it there, so the older one
 * would never walk (#449). A timeout flushes the whole pipeline so a
 * blocked step doesn't leave a stale queued move walking the wrong way.
 *
 * WHEN the lookahead leaves (#449, #450). The server walks a premature
 * move the moment the running step ends, unless it arrives in the step's
 * last SCHEDULER_MINTICKS (50 ms), when it waits those 50 ms instead. The
 * controller keeps the server's step schedule in its own send clock: a
 * move sent from rest at `s` starts at `s` (it walks on arrival, and the
 * one-way delay shifts start and every later arrival alike), a queued one
 * starts when the step before it ends, and each lasts the server's
 * duration for the tile it enters. The held direction is sampled once
 * more just before the latest send that still lands ahead of that 50 ms
 * window (less a tick and a jitter margin). Only a press still held then
 * walks on, so a tap is one step for most of a step's duration, not for
 * a fixed 140 ms, and a hold never waits on a confirmation round trip.
 *
 * Only confirmations of sends from rest estimate RTT and jitter. A server-
 * queued move includes time waiting for the tile, so it cannot measure RTT.
 * The same rule drives the pad, keyboard and joystick.
 *
 * Diagonals (numpad corners, right-stick steering) cost what the server
 * charges (creature.cpp): the step occupies its tile for twice the
 * ground time (lastStepCost = 2), and one requested while a step is
 * still running waits 1.5× the remainder (getWalkDelay). The lookahead
 * after a diagonal waits out the doubled step, so its long step never
 * banks a second move by accident, and a diagonal itself is never banked
 * early: it is sent to arrive as the running step ends. An unsent diagonal is always owed,
 * even when the input returns straight to its walking direction: a
 * diagonal is only ever deliberate, so a flick is one diagonal step.
 *
 * Every press owes exactly one move: one released before a gate opens
 * is still sent once the gate opens (up to MAX_OWED_TAPS waiting).
 *
 * Input is pulled, not pushed: `getHeldDirection` is sampled every tick,
 * which composes the joystick and keyboard with plain `??` at the call
 * site and avoids juggling two event streams.
 */
export interface WalkControllerOptions {
  client: GameClient;
  world: GameWorld;
  /** Currently held direction across all input devices, or null. */
  getHeldDirection: () => WalkDirection | null;
  /** Recheck a held input just before sending its next move between input frames. */
  canRepeat?: (dir: WalkDirection) => boolean;
  /**
   * How long to wait for the oldest outstanding step before assuming it
   * was rejected (blocked tile, CancelWalk) and flushing the pipeline.
   * 7.6 step durations at base speed are ~300–500 ms.
   */
  stepTimeoutMs?: number;
  tickMs?: number;
  /**
   * Fires right after a walk packet leaves, with the send timestamp —
   * the pre-walk prediction starts its glide here, not at confirmation.
   */
  onStepSent?: (dir: WalkDirection, now: number) => void;
  /** The server's expected straight step duration (ms) on a tile; diagonals double it here. */
  stepMs?: (occupied: {x: number; y: number; z: number}) => number;
  /** A move was due but held back this tick, and why (playtest). */
  onBlocked?: (gate: WalkGate) => void;
}

/** Why a due move was not sent on a tick. */
export type WalkGate = 'queued' | 'full' | 'lookahead' | 'suppressed';

export interface WalkControllerHandle {
  destroy(): void;
  /**
   * The server cancelled a walk (0xB5). The packet names no move, so no
   * send is blamed: tracking of the outstanding sends stops, their
   * directions are quiet briefly, and the step schedule stays so the held
   * press repeats only at its lookahead time.
   */
  cancel(): void;
}

/** Executing + one server-queued lookahead. Never more. */
const MAX_OUTSTANDING = 2;
/** Jamera's scheduler floor: a move queued in a step's last 50 ms waits 50 ms. */
const SCHEDULER_MIN_MS = 50;
/** Arrival-time spread the lookahead absorbs before any jitter is measured. */
const MIN_JITTER_MARGIN_MS = 30;
/**
 * Most the jitter estimate may move the decision earlier. One latency
 * spike would otherwise turn ordinary taps into two steps for a while.
 */
const MAX_JITTER_MARGIN_MS = 60;
/**
 * The earliest a lookahead leaves after its step began, so a quick tap is
 * one step at any speed. Binds only below a ~205 ms step (a strongly
 * hasted character on road); below ~175 ms it can cost up to 50 ms of
 * pause between steps.
 */
const MIN_LOOKAHEAD_MS = 100;
/** Step duration assumed when the caller gives no terrain (tests, early frames). */
const FALLBACK_STEP_MS = 300;
/** Initial estimate until a send from rest is confirmed. */
const INITIAL_RTT_MS = 60;
/** Server step cost of a diagonal (creature.cpp lastStepCost). */
const DIAGONAL_STEP_COST = 2;
/** Server delay factor for a diagonal requested mid-step (Creature::getWalkDelay). */
const DIAGONAL_WAIT_FACTOR = 1.5;
const isDiagonal = (dir: WalkDirection): boolean => dir >= 4;
const DIRECTIONS: ReadonlyArray<[number, number, WalkDirection]> = [
  [0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3], [1, -1, 4], [1, 1, 5], [-1, 1, 6], [-1, -1, 7],
];
/** The move one tile apart, or null (no move, a jump). */
const directionOf = (dx: number, dy: number): WalkDirection | null =>
  DIRECTIONS.find(([x, y]) => x === dx && y === dy)?.[2] ?? null;
/** Released presses still waiting to send their move. */
const MAX_OWED_TAPS = 2;
/**
 * Send-quiet window after a server cancel. A joystick held into a wall
 * would otherwise loop send→0xB5→send at tick cadence (the 800ms step
 * timeout used to rate-limit that naturally). Lifted early when the held
 * direction changes — turning away from the wall must feel instant.
 */
const CANCEL_SUPPRESS_MS = 250;

export function createWalkController(opts: WalkControllerOptions): WalkControllerHandle {
  const stepTimeoutMs = opts.stepTimeoutMs ?? 800;
  // 25ms: sends must leave within a frame of becoming eligible.
  const tickMs = opts.tickMs ?? 25;

  // Outstanding sends, oldest first. expectedStep is the world selfSteps
  // value at which this send's confirmation has landed.
  // queued: may be waiting in the server's single move slot (sent while
  // a step was still running) — nothing may be sent behind it.
  let sent: Array<{ dir: WalkDirection; sentAt: number; expectedStep: number; deadline: number; queued: boolean }> = [];
  let lastConfirmAt = -Infinity;
  let observedSteps = opts.world.selfSteps;
  let observedPos = { x: opts.world.playerX, y: opts.world.playerY, z: opts.world.playerZ };
  let roundTrip: number | undefined;
  let deviation = 0;
  // The held press and whether its own move has gone out yet.
  let press: { dir: WalkDirection; sentAt: number | null } | null = null;
  // Released presses whose move hasn't gone out, oldest first.
  let owed: WalkDirection[] = [];
  let suppressUntil = 0;
  let suppressedDirs: ReadonlySet<WalkDirection | null> = new Set();
  // The tile self stands on was entered diagonally, so it is held twice as long.
  let occupiedDiagonal = false;
  // The newest step the server was asked to walk, on the send clock: when
  // it starts there, and the tile it enters. Its duration is resampled
  // each tick, so a haste or slow that lands mid-step moves the deadline.
  // `dir` is the move (null for a teleport); after a cancel the tile it
  // enters is uncertain, so `alt` holds the other candidate and the
  // longer of the two durations counts.
  type Tile = {x: number; y: number; z: number};
  let head: { startAt: number; tile: Tile; alt?: Tile; dir: WalkDirection | null; diagonal: boolean } | null = null;
  const durationOf = (tile: Tile, diagonal: boolean): number =>
    (opts.stepMs?.(tile) ?? FALLBACK_STEP_MS) * (diagonal ? DIAGONAL_STEP_COST : 1);
  const headEnd = (): number => head
    ? head.startAt + Math.max(durationOf(head.tile, head.diagonal), head.alt ? durationOf(head.alt, head.diagonal) : 0)
    : -Infinity;

  const tick = (): void => {
    const { client, world } = opts;
    if (client.getState() !== 'in_game') {
      sent = [];
      owed = [];
      press = null;
      head = null;
      return;
    }
    const now = performance.now();
    // Route, chase and follow steps also occupy the server tile and its queue.
    const position = {x:world.playerX, y:world.playerY, z:world.playerZ};
    if (world.selfSteps !== observedSteps) {
      lastConfirmAt = now;
      // A step none of our sends explains (route, follow, chase) began
      // about a round trip ago on the send clock.
      const stepDir = directionOf(position.x - observedPos.x, position.y - observedPos.y);
      const diagonal = stepDir !== null && position.z === observedPos.z && isDiagonal(stepDir);
      if (sent.length === 0 || world.selfSteps < sent[0].expectedStep) {
        const startAt = now - (roundTrip ?? INITIAL_RTT_MS);
        // A step none of our outstanding sends explains: a route, follow
        // or chase step, or a send a cancel made us stop tracking (0xB5
        // names no move). It replaces the schedule unless the newest step
        // we asked for is still ahead of it; then it is that step only if
        // it went the same way (it simply started sooner than predicted).
        if (!head || head.startAt <= startAt || head.dir === stepDir) {
          // A server-driven diagonal holds its tile twice as long, too.
          head = { startAt, tile: position, dir: stepDir, diagonal };
        }
      }
      observedSteps = world.selfSteps;
      occupiedDiagonal = diagonal;
    } else if (position.x !== observedPos.x || position.y !== observedPos.y || position.z !== observedPos.z) {
      // Moved without a step (teleport, floor-change resync). The server
      // counts a teleport as a step too (Creature::onCreatureMove sets
      // lastStep), so the player stands there a full step.
      head = { startAt: now - (roundTrip ?? INITIAL_RTT_MS), tile: position, dir: null, diagonal: false };
    }
    observedPos = position;
    // Attribute confirmations (possibly several after a Wi-Fi batch).
    while (sent.length > 0 && world.selfSteps >= sent[0].expectedStep) {
      const confirmed = sent.shift()!;
      const elapsed = now - confirmed.sentAt;
      reportMetric('step', elapsed);
      if (!confirmed.queued && elapsed <= stepTimeoutMs) {
        reportMetric('stepRest', elapsed);
        if (roundTrip === undefined) roundTrip = elapsed;
        else {
          deviation += (Math.abs(elapsed - roundTrip) - deviation) / 4;
          roundTrip += (elapsed - roundTrip) / 8;
        }
      }
      lastConfirmAt = now;
      occupiedDiagonal = isDiagonal(confirmed.dir);
      // The queued lookahead only starts walking now — give it a full
      // window from this confirmation, not from its (early) send time.
      if (sent.length > 0) {
        const occupied = (opts.stepMs?.(position) ?? 0) * (occupiedDiagonal ? DIAGONAL_STEP_COST : 1);
        sent[0].deadline = Math.max(sent[0].deadline, now + occupied + stepTimeoutMs);
      }
    }
    // The oldest send timing out means it was rejected or lost — flush
    // everything: a queued lookahead behind a blocked step would walk
    // somewhere we no longer want.
    if (sent.length > 0 && now > sent[0].deadline) {
      telemetry('walk-timeout', { outstanding: sent.length });
      sent = [];
      head = null;
    }

    // Press edges: a new direction is a new press owing one move; a
    // RELEASED press that never sent keeps its move owed (a direction
    // rolled through on the way to another is not a tap).
    const held = opts.getHeldDirection();
    if (held !== press?.dir) {
      if (press && press.sentAt === null && (held === null || isDiagonal(press.dir))) {
        owed = [...owed, press.dir].slice(-MAX_OWED_TAPS);
      }
      press = held === null ? null : { dir: held, sentAt: null };
    }
    // Owed taps go first, in order; then the held press's own move.
    const firstMove = owed.length === 0 && press !== null && press.sentAt === null;
    const dir = owed[0] ?? press?.dir ?? null;
    if (dir === null) return;
    const block = (gate: WalkGate): void => opts.onBlocked?.(gate);
    if (now < suppressUntil) {
      if (suppressedDirs.has(dir)) return block('suppressed');
      suppressUntil = 0;
    }
    if (sent.length >= MAX_OUTSTANDING) return block('full');
    if (sent.some((s) => s.queued)) return block('queued');
    const occupiedTile = opts.stepMs?.(position);
    const occupiedDuration = occupiedTile === undefined ? undefined
      : occupiedTile * (occupiedDiagonal ? DIAGONAL_STEP_COST : 1);
    const lastDuration = sent[0]
      ? (opts.stepMs?.(stepDestination(position, sent[0].dir)) ?? 0) * (isDiagonal(sent[0].dir) ? DIAGONAL_STEP_COST : 1)
      : occupiedDuration ?? 0;
    if (isDiagonal(dir)) {
      // A diagonal reaching the server mid-step waits 1.5× the remainder,
      // and each early arrival pushes every later step back. So it is never
      // banked behind an unconfirmed move: it leaves to arrive as the
      // running step ends (that step began about half a round trip before
      // its confirmation landed here).
      if (sent.length > 0) return block('lookahead');
      const rtt = roundTrip ?? INITIAL_RTT_MS;
      if (now - lastConfirmAt < (occupiedDuration ?? 0) - rtt - tickMs) return block('lookahead');
      if (!firstMove && owed.length === 0 && opts.canRepeat && !opts.canRepeat(dir)) return;
    } else if (!firstMove && owed.length === 0) {
      // Lookahead for the held press: decided as late as the server lets
      // it, so a press released before then was a tap and walks one tile.
      // With no step scheduled (after a timeout) only the input recheck applies.
      if (head) {
        const margin = Math.min(MAX_JITTER_MARGIN_MS, Math.max(MIN_JITTER_MARGIN_MS, 2 * deviation));
        const due = Math.max(head.startAt + MIN_LOOKAHEAD_MS, headEnd() - SCHEDULER_MIN_MS - tickMs - margin);
        if (now < due) return block('lookahead');
      }
      if (opts.canRepeat && !opts.canRepeat(dir)) return;
    }

    try {
      client.send(client.getProtocol().movement.buildMove(dir));
      telemetry('walk-send', { dir, outstanding: sent.length });
    } catch (e) {
      // A throw here means the state flipped mid-tick (defensive — the
      // state check above runs in the same synchronous tick). Don't let
      // it kill the interval.
      debugConsole?.warn('[jamera] walk send failed:', e instanceof Error ? e.message : e);
      return;
    }
    const remaining = headEnd() - now;
    const queued = sent.length > 0 || remaining > 0 || now - lastConfirmAt < (occupiedDuration ?? Infinity);
    // The server starts a queued move when the running step ends, but no
    // sooner than its scheduler floor; a diagonal waits 1.5× the rest.
    head = {
      startAt: remaining > 0
        ? now + Math.max(SCHEDULER_MIN_MS, remaining * (isDiagonal(dir) ? DIAGONAL_WAIT_FACTOR : 1))
        : now,
      tile: stepDestination(sent.reduce((at, s) => stepDestination(at, s.dir), position), dir),
      dir,
      diagonal: isDiagonal(dir),
    };
    sent.push({
      dir,
      sentAt: now,
      // This send's step lands after every earlier outstanding one.
      expectedStep: world.selfSteps + sent.length + 1,
      deadline: now + stepTimeoutMs + (queued ? lastDuration * (isDiagonal(dir) ? DIAGONAL_WAIT_FACTOR : 1) : 0),
      // From rest it walks on arrival; otherwise the server may hold it
      // until the running step ends.
      queued,
    });
    if (owed.length > 0) owed.shift();
    else if (firstMove) press!.sentAt = now;
    opts.onStepSent?.(dir, now);
  };

  const timer = setInterval(tick, tickMs);

  return {
    destroy: () => clearInterval(timer),
    cancel: () => {
      telemetry('walk-cancel', { outstanding: sent.length });
      // 0xB5 names no move: it carries only the player's facing, and Jamera
      // also sends it for a failed route step and when a manual move
      // interrupts a route (stopWalk → onWalkAborted) while that move
      // stays queued. So it is attributed to no send. Tracking of every
      // outstanding send stops (a confirmation of one later is read as an
      // unexplained step), but the step schedule stays: the held press
      // repeats only at its lookahead time and only if still held, so a
      // move the server may still walk is never sent twice (#688 review).
      const outstanding = sent.map((s) => s.dir);
      sent = [];
      // Taps released while the queue was busy are separate presses: they
      // still walk once the gate opens (after the quiet, if into the wall).
      // The newest move enters one tile further if the earlier ones were
      // rejected rather than walked; time it by the slower of the two.
      if (head?.dir != null && outstanding.length > 1) {
        const position = {x: opts.world.playerX, y: opts.world.playerY, z: opts.world.playerZ};
        head = { ...head, alt: stepDestination(position, head.dir) };
      }
      // Quiet only the directions that were in flight: any of them may be
      // the one that hit the wall. Nothing in flight, nothing to quiet.
      suppressedDirs = new Set(outstanding);
      suppressUntil = outstanding.length > 0 ? performance.now() + CANCEL_SUPPRESS_MS : 0;
    },
  };
}
