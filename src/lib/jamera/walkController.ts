import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import { reportMetric } from './metrics';
import { telemetry } from './telemetry';
import type { GameWorld } from '../GameWorld';
import { stepDestination } from '../render/motion/prewalk';
import type { Direction } from '../player';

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
 * would never walk (#449). The first lookahead of a press waits most of
 * a step, so a tap is one step; a timeout flushes the whole pipeline so
 * a blocked step doesn't leave a stale queued move walking the wrong way.
 *
 * Repeats wait for the entered tile's duration less a network allowance.
 * Only confirmations of sends from rest estimate RTT and jitter. A server-
 * queued move includes time waiting for the tile, so it cannot measure RTT.
 * The same rule drives the pad, keyboard and joystick.
 *
 * Every press owes exactly one move: one released before a gate opens
 * is still sent once the gate opens (up to MAX_OWED_TAPS waiting).
 *
 * The controller polls the combined input on its timer. A keyboard press
 * ending before its first poll gets one sample while it is still held.
 */
export interface WalkControllerOptions {
  client: GameClient;
  world: GameWorld;
  /** Currently held direction across all input devices, or null. */
  getHeldDirection: () => Direction | null;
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
  onStepSent?: (dir: Direction, now: number) => void;
  /** The server's expected step duration (ms) for the next step. */
  stepMs?: (occupied: {x: number; y: number; z: number}) => number;
  /** A move was due but held back this tick, and why (playtest). */
  onBlocked?: (gate: WalkGate) => void;
}

/** Why a due move was not sent on a tick. */
export type WalkGate = 'queued' | 'full' | 'spacing' | 'lookahead' | 'suppressed';

export interface WalkControllerHandle {
  /** Sample a movement input change using the same pacing and queue as a timer tick. */
  sampleInput(): void;
  /** Drop unsent manual input when a modal or another window takes focus. */
  discardInput(): void;
  destroy(): void;
  /**
   * The server cancelled the walk (0xB5): flush the pipeline now instead
   * of waiting out the step timeout, and briefly stop re-sending.
   * `dir` is the facing from the packet — the direction that hit the
   * wall; without it the suppression falls back to the last sent
   * direction, which can be a newer lookahead the player already turned
   * to (and must not be stalled).
   */
  cancel(dir?: Direction | null): void;
}

/** Executing + one server-queued lookahead. Never more. */
const MAX_OUTSTANDING = 2;
/** Minimum spacing between a send and its lookahead follow-up. */
const PREQUEUE_AFTER_MS = 140;
/** Initial estimate until a send from rest is confirmed. */
const INITIAL_RTT_MS = 60;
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
  let sent: Array<{ dir: Direction; sentAt: number; expectedStep: number; deadline: number; queued: boolean }> = [];
  let lastSentAt = -Infinity;
  let lastConfirmAt = -Infinity;
  let observedSteps = opts.world.selfSteps;
  let roundTrip: number | undefined;
  let deviation = 0;
  // The held press and whether its own move has gone out yet.
  let press: { dir: Direction; sentAt: number | null } | null = null;
  // Released presses whose move hasn't gone out, oldest first.
  let owed: Direction[] = [];
  let lastSentDir: Direction | null = null;
  let suppressUntil = 0;
  let suppressedDir: Direction | null = null;

  const tick = (): void => {
    const { client, world } = opts;
    if (client.getState() !== 'in_game') {
      sent = [];
      owed = [];
      press = null;
      return;
    }
    const now = performance.now();
    // Route, chase and follow steps also occupy the server tile and its queue.
    if (world.selfSteps !== observedSteps) {
      lastConfirmAt = now;
      observedSteps = world.selfSteps;
    }
    const position = {x:world.playerX, y:world.playerY, z:world.playerZ};
    // Attribute confirmations (possibly several after a Wi-Fi batch).
    while (sent.length > 0 && world.selfSteps >= sent[0].expectedStep) {
      const confirmed = sent.shift()!;
      const elapsed = now - confirmed.sentAt;
      reportMetric('step', elapsed);
      if (!confirmed.queued && elapsed <= stepTimeoutMs) {
        if (roundTrip === undefined) roundTrip = elapsed;
        else {
          deviation += (Math.abs(elapsed - roundTrip) - deviation) / 4;
          roundTrip += (elapsed - roundTrip) / 8;
        }
      }
      lastConfirmAt = now;
      // The queued lookahead only starts walking now — give it a full
      // window from this confirmation, not from its (early) send time.
      if (sent.length > 0) {
        sent[0].deadline = Math.max(sent[0].deadline, now + (opts.stepMs?.(position) ?? 0) + stepTimeoutMs);
      }
    }
    // The oldest send timing out means it was rejected or lost — flush
    // everything: a queued lookahead behind a blocked step would walk
    // somewhere we no longer want.
    if (sent.length > 0 && now > sent[0].deadline) {
      telemetry('walk-timeout', { outstanding: sent.length });
      sent = [];
    }

    // Press edges: a new direction is a new press owing one move; a
    // RELEASED press that never sent keeps its move owed (a direction
    // rolled through on the way to another is not a tap).
    const held = opts.getHeldDirection();
    if (held !== press?.dir) {
      if (press && press.sentAt === null && held === null) owed = [...owed, press.dir].slice(-MAX_OWED_TAPS);
      press = held === null ? null : { dir: held, sentAt: null };
    }
    // Owed taps go first, in order; then the held press's own move.
    const firstMove = owed.length === 0 && press !== null && press.sentAt === null;
    const dir = owed[0] ?? press?.dir ?? null;
    if (dir === null) return;
    const block = (gate: WalkGate): void => opts.onBlocked?.(gate);
    if (now < suppressUntil) {
      if (dir === suppressedDir) return block('suppressed');
      suppressUntil = 0;
    }
    if (sent.length >= MAX_OUTSTANDING) return block('full');
    if (sent.some((s) => s.queued)) return block('queued');
    const occupiedDuration = opts.stepMs?.(position);
    const previousDestination = sent[0] ? stepDestination(position, sent[0].dir) : position;
    const lastDuration = previousDestination === position ? occupiedDuration ?? 0 : opts.stepMs?.(previousDestination) ?? 0;
    if (!firstMove && owed.length === 0) {
      // Lookahead for the held press: never inside a tap's duration.
      if (now - lastSentAt < PREQUEUE_AFTER_MS) return block('spacing');
      const lead = 100 + (roundTrip ?? INITIAL_RTT_MS) / 2 + Math.max(tickMs, 2 * deviation);
      // Preserve the measured #449 one-step window for ordinary 300 ms taps.
      const tapWindow = Math.min(300, lastDuration - 150);
      if (now - lastSentAt < Math.max(lastDuration - lead, tapWindow)) return block('lookahead');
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
    const queued = sent.length > 0 || now - lastConfirmAt < (occupiedDuration ?? Infinity);
    sent.push({
      dir,
      sentAt: now,
      // This send's step lands after every earlier outstanding one.
      expectedStep: world.selfSteps + sent.length + 1,
      deadline: now + stepTimeoutMs + (queued ? lastDuration : 0),
      // From rest it walks on arrival; otherwise the server may hold it
      // until the running step ends.
      queued,
    });
    if (owed.length > 0) owed.shift();
    else if (firstMove) press!.sentAt = now;
    lastSentAt = now;
    lastSentDir = dir;
    opts.onStepSent?.(dir, now);
  };

  const timer = setInterval(tick, tickMs);

  return {
    sampleInput: tick,
    discardInput() { press = null; owed = []; },
    destroy: () => clearInterval(timer),
    cancel: (dir?: Direction | null) => {
      telemetry('walk-cancel', { outstanding: sent.length });
      sent = [];
      owed = [];
      suppressedDir = dir ?? lastSentDir;
      suppressUntil = performance.now() + CANCEL_SUPPRESS_MS;
    },
  };
}
