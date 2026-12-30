import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import { reportMetric } from './metrics';
import { inSpan } from '../frameSpans';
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
 * Never a send while a move may still sit in the server's queue: a newer
 * move replaces it there, so the older one would never walk (#449). Its
 * confirmation says that the queue is free. With a player far away that
 * comes after the step is over (#973), so there the time at which the
 * server began the step counts too: known from the last confirmation, the
 * round trip and the steps' durations. Only while the last answer came when
 * it was expected: after stairs, a slowdown or a clicked route the server
 * is busy for longer than the page knows. If a step replaced another all
 * the same, one answer never comes; it is given up soon, or every later
 * answer would count for the step before its own. Three moves are
 * unanswered at most, which is the full pace up to a round trip of nearly
 * two steps. The first lookahead of a press waits most of
 * a step, so a tap is one step; a timeout flushes the whole pipeline so
 * a blocked step doesn't leave a stale queued move walking the wrong way.
 *
 * Repeats wait for the entered tile's duration less a network allowance.
 * Only confirmations of sends from rest estimate RTT and jitter. A server-
 * queued move includes time waiting for the tile, so it cannot measure RTT.
 * The same rule drives the pad, keyboard and joystick.
 *
 * Diagonals (numpad corners, two D-pad directions, a stick held into a corner) cost what the server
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
  /** Presses that came and went between two ticks, in order. Read once per tick, after getHeldDirection. */
  takeTaps?: () => WalkDirection[];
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
   * `solid`: the step leads onto a tile that looks solid, so the server
   * will most likely refuse it and no step should be drawn ahead (#849).
   */
  onStepSent?: (dir: WalkDirection, now: number, solid: boolean) => void;
  /**
   * Can the client already see that a step onto this tile will be refused
   * (a tree, a wall, a creature that stands there)? The walk is still
   * sent: the server alone knows. Only the drawing and the turn follow it.
   */
  solidAhead?: (to: { x: number; y: number; z: number }) => boolean;
  /** May a step go out before the last one is answered? Without it every step waits, and with a slow line the walk is slower. */
  fullPace?: () => boolean;
  /** Is this tile one to stop before in time (a creature near it, a burning field)? Then every step waits for the answers. */
  carefulAt?: (to: { x: number; y: number; z: number }) => boolean;
  /** A step was given up without an answer: another one took its place on the server. */
  onLost?: () => void;
  /** The server refused the step onto this tile. */
  onRefused?: (to: { x: number; y: number; z: number }) => void;
  /** Which way the character faces now, as on the wire (0–3). */
  facing?: () => number | undefined;
  /** The server's expected straight step duration (ms) on a tile. */
  stepMs?: (occupied: {x: number; y: number; z: number}) => number;
  /** How many straight steps' time the server charges for a diagonal one. */
  diagonalCost?: () => number;
  /** A move was due but held back this tick, and why (playtest). */
  onBlocked?: (gate: WalkGate) => void;
}

/** Why a due move was not sent on a tick. */
export type WalkGate = 'queued' | 'full' | 'spacing' | 'lookahead' | 'suppressed';

export interface WalkControllerHandle {
  destroy(): void;
  /**
   * The server cancelled the walk (0xB5): flush the pipeline now instead
   * of waiting out the step timeout, and briefly stop re-sending.
   * `dir` is the facing from the packet — the direction that hit the
   * wall; without it the suppression falls back to the last sent
   * direction, which can be a newer lookahead the player already turned
   * to (and must not be stalled).
   * `refused`: the server said no to a step. Without it the cancel may
   * just as well have ended a route or a chase, or the character may not
   * move at all, and says nothing about the tile ahead.
   */
  cancel(dir?: WalkDirection | null, refused?: boolean): void;
}

/** One the server walks, one it has queued, and one whose answer is still on its way. */
const MAX_OUTSTANDING = 3;
/** A move sent without an answer to the last one gets there this long before the step it follows ends. */
const UNANSWERED_LEAD_MS = 60;
/** What an uneven line may shift an arrival by, at least and at most. More than that was no unevenness: stairs, or another line. */
const UNEVEN_MS = 50;
const UNEVEN_MAX_MS = 100;
/** With a shorter way there and back the answers come early enough: every step waits for them. */
const SLOW_LINE_MS = 80;
/** After a step sent ahead, an answer this late is not coming any more (or a whole step late, if that is longer). */
const LOST_MS = 200;
/** A tile that takes this much longer than when its step was sent: the character was slowed. */
const SLOWED = 1.1;
/** Steps that the way there and back is taken from. */
const WAYS = 3;
/** Minimum spacing between a send and its lookahead follow-up. */
const PREQUEUE_AFTER_MS = 140;
/** Initial estimate until a send from rest is confirmed. */
const INITIAL_RTT_MS = 60;
/** Server step cost of a diagonal (creature.cpp lastStepCost) where nobody says otherwise. */
const DIAGONAL_STEP_COST = 2;
/** Server delay factor for a diagonal requested mid-step (Creature::getWalkDelay). */
const DIAGONAL_WAIT_FACTOR = 1.5;
const isDiagonal = (dir: WalkDirection): boolean => dir >= 4;
/** Released presses still waiting to send their move. */
const MAX_OWED_TAPS = 2;
/**
 * Send-quiet window after a server cancel. A joystick held into a wall
 * would otherwise loop send→0xB5→send at tick cadence (the 800ms step
 * timeout used to rate-limit that naturally). Lifted early when the held
 * direction changes — turning away from the wall must feel instant.
 */
const CANCEL_SUPPRESS_MS = 250;
/**
 * The answer to a turn is on its way for this long at most. While one press is
 * held into a wall, no second turn the same way is sent before.
 */
const TURN_AGAIN_MS = 1000;

export function createWalkController(opts: WalkControllerOptions): WalkControllerHandle {
  const stepTimeoutMs = opts.stepTimeoutMs ?? 800;
  // 25ms: sends must leave within a frame of becoming eligible.
  const tickMs = opts.tickMs ?? 25;

  // Outstanding sends, oldest first. expectedStep is the world selfSteps
  // value at which this send's confirmation has landed.
  // queued: may be waiting in the server's single move slot (sent while
  // a step was still running) — nothing may be sent behind it.
  // solid: it leads onto a tile that looks solid, so it most likely moves the character nowhere.
  let sent: Array<{ dir: WalkDirection; sentAt: number; expectedStep: number; deadline: number; queued: boolean; solid: boolean; beginsAt: number; due: number; duringRoute: boolean; stepMs: number; to: { x: number; y: number; z: number } }> = [];
  let lastSentAt = -Infinity;
  let lastConfirmAt = -Infinity;
  let observedSteps = opts.world.selfSteps;
  let roundTrip: number | undefined;
  let deviation = 0;
  // The way there and back as the last steps showed it. A step tells it when it began on arrival: from rest,
  // or when the server had been waiting for it. The shortest counts: too early, a step would replace the one before it.
  let ways: number[] = [];
  const wayThereAndBack = (): number => ways.length > 0 ? Math.min(...ways) : INITIAL_RTT_MS;
  let answered = { at: -Infinity, stepMs: 0 };
  // The last step that no send of the player's asked for. While a route still runs, its steps count for the sends.
  let routeStepAt = -Infinity;
  const uneven = (): number => Math.min(UNEVEN_MAX_MS, Math.max(UNEVEN_MS, Math.max(...ways) - wayThereAndBack()));
  // The last answer came when it was expected, so the server is where the page thinks it is.
  let onTime = false;
  // One of the unanswered steps went out before the answer to the one before it.
  let sentAhead = false;
  let stood = { x: opts.world.playerX, y: opts.world.playerY, z: opts.world.playerZ };
  const takes = (to: { x: number; y: number; z: number }, diagonal: boolean): number => (opts.stepMs?.(to) ?? 0) * (diagonal ? diagonalCost() : 1);
  // The held press and whether its own move has gone out yet.
  let press: { dir: WalkDirection; sentAt: number | null } | null = null;
  // Released presses whose move hasn't gone out, oldest first.
  let owed: WalkDirection[] = [];
  let lastSentDir: WalkDirection | null = null;
  let suppressUntil = 0;
  let suppressedDirs: ReadonlySet<WalkDirection | null> = new Set();
  // The tile self stands on was entered diagonally, so it is held longer.
  let occupiedDiagonal = false;
  const diagonalCost = (): number => opts.diagonalCost?.() ?? DIAGONAL_STEP_COST;
  // The last turn towards something solid, so that holding the direction sends it once.
  let turned: { dir: WalkDirection; until: number } | null = null;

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
    const steps = world.selfSteps - observedSteps;
    let own = 0;
    if (steps !== 0) {
      lastConfirmAt = now;
      observedSteps = world.selfSteps;
      occupiedDiagonal = false;
    }
    const position = {x:world.playerX, y:world.playerY, z:world.playerZ};
    // Attribute confirmations (possibly several after a Wi-Fi batch).
    while (sent.length > 0 && world.selfSteps >= sent[0].expectedStep) {
      const confirmed = sent.shift()!;
      const elapsed = now - confirmed.sentAt;
      own++;
      const known = wayThereAndBack(), shown = now - confirmed.beginsAt;
      onTime = now - confirmed.due <= UNEVEN_MS;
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
      // No answer comes sooner than the way takes. That it took longer counts only while each answer is surely that of
      // its own step: with steps sent ahead one may be missing.
      if (elapsed < known) {
        if (confirmed.duringRoute) routeStepAt = now;
        else ways = [...ways, elapsed].slice(-WAYS);
      } else if (!sentAhead && elapsed <= stepTimeoutMs) {
        const waited = !confirmed.queued || now - answered.at > answered.stepMs + UNEVEN_MS;
        ways = [...ways, waited ? elapsed : Math.max(known, shown)].slice(-WAYS);
      }
      answered = { at: now, stepMs: confirmed.stepMs };
      // This answer dates the server's step, and with it the ones waiting behind it.
      let endsAt = now - wayThereAndBack() + confirmed.stepMs;
      for (const s of sent) {
        s.beginsAt = Math.max(s.sentAt, endsAt);
        endsAt = s.beginsAt + s.stepMs;
      }
      // The queued lookahead only starts walking now — give it a full
      // window from this confirmation, not from its (early) send time.
      if (sent.length > 0) {
        const occupied = (opts.stepMs?.(position) ?? 0) * (occupiedDiagonal ? diagonalCost() : 1);
        sent[0].deadline = Math.max(sent[0].deadline, now + occupied + stepTimeoutMs);
      }
    }
    // Stairs, a teleport, a route or a chase: how long the server is busy with those is not known.
    if (own !== steps) routeStepAt = now;
    if (own !== steps || position.z !== stood.z || Math.max(Math.abs(position.x - stood.x), Math.abs(position.y - stood.y)) > Math.max(steps, 0)) onTime = false;
    stood = position;
    if (sent.length === 0) sentAhead = false;
    // Only if the server has been heard since: with a line that stands still the answer is on its way.
    else if (sentAhead && now > sent[0].beginsAt + wayThereAndBack() + uneven() + Math.max(LOST_MS, sent[0].stepMs)
      && (client.heardAt ?? -Infinity) > sent[0].beginsAt + wayThereAndBack()) {
      telemetry('walk-lost', { outstanding: sent.length });
      sent = [];
      sentAhead = onTime = false;
      ways = [];
      opts.onLost?.();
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
      if (press && press.sentAt === null && (held === null || isDiagonal(press.dir))) {
        owed = [...owed, press.dir].slice(-MAX_OWED_TAPS);
      }
      press = held === null ? null : { dir: held, sentAt: null };
      // A new press is a new wish: the character may have turned away since.
      turned = null;
    }
    // Presses the page was too busy to see held came before the one held now.
    const taps = opts.takeTaps?.() ?? [];
    if (taps.length > 0) owed = [...owed, ...taps].slice(-MAX_OWED_TAPS);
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
    // Where the character stands when the server reaches this move. A move
    // into something solid that is still unanswered takes it nowhere.
    const from = sent.reduce((at, earlier) => earlier.solid ? at : stepDestination(at, earlier.dir), position);
    if (sent.some((s) => s.queued)) {
      const last = sent[sent.length - 1];
      const nextStep = !firstMove && owed.length === 0;
      if (!opts.fullPace?.() || !onTime || ways.length < 2 || wayThereAndBack() < SLOW_LINE_MS
        || last.stepMs <= 0 || sent.some((s) => s.solid || isDiagonal(s.dir) || takes(s.to, false) > s.stepMs * SLOWED)
        || now > sent[0].beginsAt + wayThereAndBack() + UNEVEN_MS
        || now < last.beginsAt + uneven()
        || nextStep && now < last.beginsAt + last.stepMs - UNANSWERED_LEAD_MS
        || opts.carefulAt?.(from) || opts.carefulAt?.(stepDestination(from, dir))) return block('queued');
      sentAhead = true;
    } else if (sent.length > 1) return block('full');
    const occupiedTile = opts.stepMs?.(position);
    const occupiedDuration = occupiedTile === undefined ? undefined
      : occupiedTile * (occupiedDiagonal ? diagonalCost() : 1);
    const lastDuration = sent[0]
      ? (opts.stepMs?.(stepDestination(position, sent[0].dir)) ?? 0) * (isDiagonal(sent[0].dir) ? diagonalCost() : 1)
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
      // Lookahead for the held press: never inside a tap's duration.
      // Once the press is clearly a hold, steps shorter than that keep the server's pace.
      const holding = press !== null && press.sentAt !== lastSentAt && lastDuration > 0;
      const spacing = holding ? Math.min(PREQUEUE_AFTER_MS, Math.max(tickMs, lastDuration - tickMs)) : PREQUEUE_AFTER_MS;
      if (now - lastSentAt < spacing) return block('spacing');
      const lead = 100 + (roundTrip ?? INITIAL_RTT_MS) / 2 + Math.max(tickMs, 2 * deviation);
      // Preserve the measured #449 one-step window for ordinary 300 ms taps.
      const tapWindow = Math.min(300, lastDuration - 150);
      if (now - lastSentAt < Math.max(lastDuration - lead, tapWindow)) return block('lookahead');
      if (opts.canRepeat && !opts.canRepeat(dir)) return;
    }

    const solid = opts.solidAhead?.(stepDestination(from, dir)) ?? false;
    try {
      // The server refuses a step into a wall and leaves the facing as it was.
      // The player meant to face it. Not in the middle of a step, which has its own facing.
      if (solid && !isDiagonal(dir) && sent.length === 0 && opts.facing && opts.facing() !== dir
        && !(turned?.dir === dir && now < turned.until)) {
        client.send(client.getProtocol().movement.buildTurn(dir as 0 | 1 | 2 | 3));
        turned = { dir, until: now + TURN_AGAIN_MS };
      }
      client.send(client.getProtocol().movement.buildMove(dir));
      telemetry('walk-send', { dir, outstanding: sent.length });
    } catch (e) {
      // A throw here means the state flipped mid-tick (defensive — the
      // state check above runs in the same synchronous tick). Don't let
      // it kill the interval.
      debugConsole?.warn('[jamera] walk send failed:', e instanceof Error ? e.message : e);
      return;
    }
    const last = sent[sent.length - 1];
    const beginsAt = last ? Math.max(now, last.beginsAt + last.stepMs)
      : now - lastConfirmAt < (occupiedDuration ?? Infinity) ? Math.max(now, lastConfirmAt - wayThereAndBack() + (occupiedDuration ?? 0)) : now;
    const queued = sent.length > 0 || now - lastConfirmAt < (occupiedDuration ?? Infinity);
    sent.push({
      dir,
      sentAt: now,
      // This send's step lands after every earlier outstanding one.
      expectedStep: world.selfSteps + sent.length + 1,
      deadline: now + stepTimeoutMs + (queued ? lastDuration * (isDiagonal(dir) ? DIAGONAL_WAIT_FACTOR : 1) : 0),
      // From rest it walks on arrival; otherwise the server may hold it
      // until the running step ends.
      queued,
      solid,
      beginsAt,
      due: beginsAt + wayThereAndBack(),
      duringRoute: now - routeStepAt < 1.5 * (occupiedDuration ?? 0) || !!last?.duringRoute,
      stepMs: takes(stepDestination(from, dir), isDiagonal(dir)),
      to: stepDestination(from, dir),
    });
    if (owed.length > 0) owed.shift();
    else if (firstMove) press!.sentAt = now;
    lastSentAt = now;
    lastSentDir = dir;
    if (turned && turned.dir !== dir) turned = null;
    opts.onStepSent?.(dir, now, solid);
  };

  const timer = setInterval(() => inSpan('walk', tick), tickMs);

  return {
    destroy: () => clearInterval(timer),
    cancel: (dir?: WalkDirection | null, refused = false) => {
      telemetry('walk-cancel', { outstanding: sent.length });
      // Steps made in the same packet are still in the list: the tick has not seen them yet.
      const { world } = opts, failed = refused && sent.find(({ expectedStep }) => expectedStep > world.selfSteps);
      if (failed) opts.onRefused?.(stepDestination({ x: world.playerX, y: world.playerY, z: world.playerZ }, failed.dir));
      sent = [];
      owed = [];
      onTime = false;
      // 0xB5 carries the player's facing, always cardinal, so a rejected
      // diagonal would never match it: suppress the last diagonal too.
      suppressedDirs = new Set([dir ?? lastSentDir, ...(lastSentDir !== null && isDiagonal(lastSentDir) ? [lastSentDir] : [])]);
      suppressUntil = performance.now() + CANCEL_SUPPRESS_MS;
    },
  };
}
