import { describe, expect, it } from 'vitest';
import {
  PREWALK_CATCHUP_MS,
  PREWALK_CONFIRM_GRACE_MS,
  beginRoute,
  beginStep,
  confirmSelfMoves,
  confirmStep,
  createPrewalk,
  flushPrewalk,
  prewalkActiveStep,
  prewalkContinuation,
  prewalkStateAt,
  settlePrewalk,
  type PrewalkState,
} from '../lib/render/motion/prewalk';
import type { WalkDirection } from '../lib/net/common/types';
import { Direction } from '../lib/player';
import { RENDER_DELAY_MS } from '../lib/render/motion/playout';

const ANCHOR = { x: 100, y: 200, z: 7 };

/** A level-1 character's real step duration — well past RENDER_DELAY_MS. */
const SLOW_STEP_MS = 680;

function heldWalkEast(pw: PrewalkState, now: number, count: number): void {
  for (let i = 0; i < count; i++) beginStep(pw, ANCHOR, Direction.East, now, SLOW_STEP_MS);
}

describe('beginStep + prewalkStateAt', () => {
  it('glides from the send instant over the expected step duration', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    expect(prewalkStateAt(pw, 1000)).toEqual({ x: 100, y: 200, moving: true });
    const mid = prewalkStateAt(pw, 1000 + SLOW_STEP_MS / 2);
    expect(mid?.x).toBeCloseTo(100.5, 5);
    expect(mid?.moving).toBe(true);
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS)).toEqual({ x: 101, y: 200, moving: false });
  });

  it('returns null with nothing predicted — callers fall back to playout', () => {
    expect(prewalkStateAt(createPrewalk(), 1000)).toBeNull();
  });

  it('chains a banked lookahead step at the previous glide END, not its send time', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    // The controller banks the second send 140ms after the first.
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    // Still crossing the first tile.
    expect(prewalkStateAt(pw, 1500)?.x).toBeLessThan(101);
    // The second glide begins exactly where and when the first lands.
    const boundary = prewalkStateAt(pw, 1000 + SLOW_STEP_MS);
    expect(boundary?.x).toBe(101);
    const second = prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 1.5);
    expect(second?.x).toBeCloseTo(101.5, 5);
    expect(second?.moving).toBe(true);
  });

  it('a held slow walk renders as continuous motion (the stutter regression)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    // Sample the whole two-step span: never idle, x strictly advances.
    let prevX = prewalkStateAt(pw, 1000)!.x;
    for (let t = 1050; t < 1000 + 2 * SLOW_STEP_MS; t += 50) {
      const s = prewalkStateAt(pw, t)!;
      expect(s.moving).toBe(true);
      expect(s.x).toBeGreaterThan(prevX);
      prevX = s.x;
    }
  });

  it('caps pending predictions at the pipeline depth', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 3);
    expect(pw.steps).toHaveLength(2);
  });

  it('walking each cardinal direction lands one tile over', () => {
    const cases: Array<[Direction, number, number]> = [
      [Direction.North, 100, 199],
      [Direction.East, 101, 200],
      [Direction.South, 100, 201],
      [Direction.West, 99, 200],
    ];
    for (const [dir, x, y] of cases) {
      const pw = createPrewalk();
      beginStep(pw, ANCHOR, dir, 1000, SLOW_STEP_MS);
      expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS)).toEqual({ x, y, moving: false });
    }
  });
});

describe('confirmStep', () => {
  it('a matching confirmation marks the step and leaves the glide untouched', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    const mid = prewalkStateAt(pw, 1300);
    expect(confirmStep(pw, { x: 101, y: 200, z: 7 }, 1700)).toBe(true);
    expect(prewalkStateAt(pw, 1300)).toEqual(mid);
  });

  it('confirms pipelined steps oldest-first', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    expect(confirmStep(pw, { x: 101, y: 200, z: 7 }, 1700)).toBe(true);
    expect(confirmStep(pw, { x: 102, y: 200, z: 7 }, 2400)).toBe(true);
    expect(pw.steps.every((s) => s.confirmed)).toBe(true);
  });

  it('a position two tiles off flushes the chain (snap to the server)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    expect(confirmStep(pw, { x: 100, y: 202, z: 7 }, 1700)).toBe(false);
    expect(prewalkStateAt(pw, 1700)).toBeNull();
  });

  it('a floor change flushes even when x/y match (stairs move you)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    expect(confirmStep(pw, { x: 101, y: 200, z: 6 }, 1700)).toBe(false);
    expect(pw.steps).toHaveLength(0);
  });

  it('a self move with nothing predicted flushes (server push while resting)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1700);
    // The push arrives after the walk fully confirmed — chain still holds
    // the resting step, but no pending prediction explains the move.
    expect(confirmStep(pw, { x: 101, y: 199, z: 7 }, 1900)).toBe(false);
    expect(prewalkStateAt(pw, 1900)).toBeNull();
  });
});

describe('confirmStep catch-up (duration drift correction)', () => {
  it('an on-time confirmation (glide already ended) leaves the timing alone', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1000 + SLOW_STEP_MS + 40);
    expect(pw.steps[0]).toMatchObject({ startAt: 1000, stepMs: SLOW_STEP_MS });
  });

  it('an early confirmation compresses the rest of the glide without moving the character', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    // The server finished the step at 1450 — our 680ms guess was ~230ms
    // too slow (wrong ground, a haste). The rendered position at the
    // confirmation instant must not jump…
    const u = 450 / SLOW_STEP_MS;
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1450);
    expect(prewalkStateAt(pw, 1450)?.x).toBeCloseTo(100 + u, 5);
    // …but the remainder finishes within the catch-up window instead of
    // dragging the lag into every chained step.
    expect(prewalkStateAt(pw, 1450 + PREWALK_CATCHUP_MS))
      .toEqual({ x: 101, y: 200, moving: false });
  });

  it('chained steps shift up by the time the compression saved', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS); // starts at 1680
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1300);
    // First glide now ends at 1300 + 120 = 1420; the lookahead follows
    // immediately instead of waiting out the stale 1680.
    expect(pw.steps[1].startAt).toBe(1420);
    expect(prewalkStateAt(pw, 1420 + SLOW_STEP_MS / 2)?.x).toBeCloseTo(101.5, 5);
  });

  it('a confirmation beating the glide start dashes the tile in the window', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    // Both confirmations arrive in one delivery burst at 1500.
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1500);
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 1500);
    // The second glide hadn't started; it dashes from its own tile and
    // the whole chain is done a window later, not at the stale 2360.
    expect(prewalkStateAt(pw, 1500 + 2 * PREWALK_CATCHUP_MS))
      .toEqual({ x: 102, y: 200, moving: false });
  });
});

describe('prewalkActiveStep', () => {
  it('exposes the in-flight step and null while resting', () => {
    const pw = createPrewalk();
    expect(prewalkActiveStep(pw, 1000)).toBeNull();
    beginStep(pw, ANCHOR, Direction.North, 1000, SLOW_STEP_MS);
    expect(prewalkActiveStep(pw, 1300)).toMatchObject({ toX: 100, toY: 199 });
    expect(prewalkActiveStep(pw, 1000 + SLOW_STEP_MS)).toBeNull();
  });
});

describe('confirmSelfMoves (batched confirmations)', () => {
  it('attributes a delivery burst oldest-first when the final position agrees', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    confirmSelfMoves(pw, 2, { x: 102, y: 200, z: 7 }, 2400);
    expect(pw.steps.every((s) => s.confirmed)).toBe(true);
    expect(prewalkStateAt(pw, 1300)?.moving).toBe(true);
  });

  it('flushes when the final position disagrees with the chain', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    confirmSelfMoves(pw, 2, { x: 103, y: 201, z: 7 }, 2400);
    expect(prewalkStateAt(pw, 2400)).toBeNull();
  });

  it('flushes when the burst outnumbers the pending pipeline (unexplained move)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmSelfMoves(pw, 2, { x: 102, y: 200, z: 7 }, 2400);
    expect(prewalkStateAt(pw, 2400)).toBeNull();
  });

  it('a single confirmation behaves exactly like confirmStep', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmSelfMoves(pw, 1, { x: 101, y: 200, z: 7 }, 1700);
    expect(pw.steps[0].confirmed).toBe(true);
  });
});

describe('settlePrewalk', () => {
  it('expires a prediction whose confirmation never arrives', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    const deadline = 1000 + SLOW_STEP_MS + PREWALK_CONFIRM_GRACE_MS;
    settlePrewalk(pw, deadline, RENDER_DELAY_MS);
    expect(pw.steps).toHaveLength(1);
    settlePrewalk(pw, deadline + 1, RENDER_DELAY_MS);
    expect(pw.steps).toHaveLength(0);
  });

  it('hands off to the playout buffer only after the delayed timeline settles', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    const confirmedAt = 1000 + SLOW_STEP_MS + 40;
    confirmStep(pw, { x: 101, y: 200, z: 7 }, confirmedAt);
    // Confirmed and played out, but the playout buffer is still gliding
    // toward the tile on its delayed timeline — keep resting here.
    settlePrewalk(pw, confirmedAt + RENDER_DELAY_MS - 1, RENDER_DELAY_MS);
    expect(prewalkStateAt(pw, confirmedAt + RENDER_DELAY_MS - 1))
      .toEqual({ x: 101, y: 200, moving: false });
    settlePrewalk(pw, confirmedAt + RENDER_DELAY_MS, RENDER_DELAY_MS);
    expect(prewalkStateAt(pw, confirmedAt + RENDER_DELAY_MS)).toBeNull();
  });

  it('a held walk never stalls behind fully-confirmed finished steps', () => {
    const pw = createPrewalk();
    // Walk east continuously: send, confirm, keep sending.
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1700);
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 2380);
    // Both earlier steps confirmed; the third send predicts from x=102.
    beginStep(pw, ANCHOR, Direction.East, 2400, SLOW_STEP_MS);
    const s = prewalkStateAt(pw, 2400 + SLOW_STEP_MS - 1);
    expect(s?.x).toBeGreaterThan(102);
    expect(s?.moving).toBe(true);
  });
});

describe('prewalkContinuation', () => {
  it('is null on an empty chain — the next step leaves the anchor', () => {
    expect(prewalkContinuation(createPrewalk())).toBeNull();
  });

  it('is the chain tail for held-direction steps', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    expect(prewalkContinuation(pw)).toEqual({ x: 102, y: 200, z: 7 });
  });

  it('skips the unconfirmed tail of a route — a manual step will drop it', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, [1, 1, 2], 1000, () => SLOW_STEP_MS);
    // Nothing confirmed: the interrupting step leaves the anchor, so its
    // duration must come from the anchor tile, not the route's tail.
    expect(prewalkContinuation(pw)).toBeNull();
    confirmSelfMoves(pw, 1, { x: 101, y: 200, z: 7 }, 1100);
    // One confirmed step: the manual step chains off it.
    expect(prewalkContinuation(pw)).toEqual({ x: 101, y: 200, z: 7 });
  });
});

describe('beginRoute (tap-to-walk prediction)', () => {
  const flatStepMs = (): number => SLOW_STEP_MS;
  // east, east, south — a plain three-tile tap.
  const ROUTE: WalkDirection[] = [1, 1, 2];

  it('predicts the whole route as one continuous chained glide', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    expect(pw.steps).toHaveLength(3);
    // Mid-second-step: continuous motion, no per-step sends involved.
    const mid = prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 1.5);
    expect(mid?.x).toBeCloseTo(101.5, 5);
    expect(mid?.moving).toBe(true);
    // Route end: rests on the tapped tile.
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 3))
      .toEqual({ x: 102, y: 201, moving: false });
  });

  it('asks stepMsFrom per departure tile, flagging diagonals', () => {
    const pw = createPrewalk();
    const asked: Array<{ x: number; y: number; diagonal: boolean }> = [];
    // east, then north-east (an escape move in a real route).
    beginRoute(pw, ANCHOR, [1, 4], 1000, (from, diagonal) => {
      asked.push({ x: from.x, y: from.y, diagonal });
      return diagonal ? 2 * SLOW_STEP_MS : SLOW_STEP_MS;
    });
    expect(asked).toEqual([
      { x: 100, y: 200, diagonal: false },
      { x: 101, y: 200, diagonal: true },
    ]);
    // The diagonal lands one tile north-east over its doubled duration.
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 3))
      .toEqual({ x: 102, y: 199, moving: false });
  });

  it('a new tap replaces the predicted route like the server replaces the walk', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    beginRoute(pw, ANCHOR, [0], 1200, flatStepMs);
    expect(pw.steps).toHaveLength(1);
    expect(prewalkStateAt(pw, 1200 + SLOW_STEP_MS))
      .toEqual({ x: 100, y: 199, moving: false });
  });

  it('server confirmations retire route steps oldest-first', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    confirmSelfMoves(pw, 1, { x: 101, y: 200, z: 7 }, 1700);
    confirmSelfMoves(pw, 1, { x: 102, y: 200, z: 7 }, 2400);
    expect(pw.steps.filter((s) => !s.confirmed)).toHaveLength(1);
  });

  it('a blocked route flushes at the first disagreeing confirmation', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    // A monster stepped into the path; the server rerouted us south.
    confirmSelfMoves(pw, 1, { x: 100, y: 201, z: 7 }, 1700);
    expect(prewalkStateAt(pw, 1700)).toBeNull();
  });

  it('a manual step during an unconfirmed route restarts the chain from the anchor', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    // The player grabs the keyboard mid-route: the server drops the
    // route, so the prediction must not chain off the route's tail.
    beginStep(pw, ANCHOR, 2, 1300, SLOW_STEP_MS);
    expect(pw.steps).toHaveLength(1);
    expect(pw.steps[0]).toMatchObject({ fromX: 100, fromY: 200, toX: 100, toY: 201 });
    expect(pw.fromRoute).toBe(false);
  });

  it('a manual step during a route keeps confirmed steps and chains off them', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    confirmSelfMoves(pw, 1, { x: 101, y: 200, z: 7 }, 1100);
    // Only the unconfirmed tail is stale; the confirmed step is still
    // playing out and the manual step continues from its target.
    beginStep(pw, ANCHOR, 2, 1300, SLOW_STEP_MS);
    expect(pw.steps).toHaveLength(2);
    expect(pw.steps[0]).toMatchObject({ toX: 101, toY: 200, confirmed: true });
    expect(pw.steps[1]).toMatchObject({ fromX: 101, fromY: 200, toX: 101, toY: 201, confirmed: false });
    expect(pw.fromRoute).toBe(false);
  });
});

describe('flushPrewalk', () => {
  it('empties the chain (cancel/0xB5 path)', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    flushPrewalk(pw);
    expect(prewalkStateAt(pw, 1000)).toBeNull();
  });
});

describe('a replacement at the server’s single queued move', () => {
  it('keeps the rendered position continuous when north supersedes queued east', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 25, 500);
    beginStep(pw, ANCHOR, Direction.North, 175, 500);
    const seen = prewalkStateAt(pw, 250)!;
    expect(seen.x).toBeGreaterThan(ANCHOR.x);
    const north = { ...ANCHOR, y: ANCHOR.y - 1 };
    expect(confirmStep(pw, north, 250)).toBe(true);
    expect(prewalkStateAt(pw, 250)).toMatchObject({ x: seen.x, y: seen.y });
    expect(prewalkStateAt(pw, 250 + PREWALK_CATCHUP_MS)).toMatchObject({ x: north.x, y: north.y });
    expect(prewalkContinuation(pw)).toEqual(north);
  });

  it('glides back to the west neighbour on a reversal without changing the confirmed facing', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 25, 500);
    beginStep(pw, ANCHOR, Direction.West, 175, 500);
    const before = prewalkStateAt(pw, 250)!;
    expect(confirmStep(pw, { ...ANCHOR, x: ANCHOR.x - 1 }, 250)).toBe(true);
    expect(prewalkStateAt(pw, 250)?.x).toBe(before.x);
    const active = prewalkActiveStep(pw, 250)!;
    expect(active.toX - active.fromX).toBe(-1);
    expect(prewalkStateAt(pw, 250 + PREWALK_CATCHUP_MS)?.x).toBe(ANCHOR.x - 1);
  });

  it('plays both steps if the old east bank executed before the north request arrived', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 25, 500);
    beginStep(pw, ANCHOR, Direction.North, 175, 500);
    expect(confirmStep(pw, { ...ANCHOR, x: ANCHOR.x + 1 }, 270)).toBe(true);
    expect(confirmStep(pw, { ...ANCHOR, x: ANCHOR.x + 1, y: ANCHOR.y - 1 }, 770)).toBe(true);
    expect(pw.steps).toHaveLength(2);
  });
});

describe('a confirmation one tile off the prediction (#450)', () => {
  // The TV flush, from the #449 walker: a held walk west left a banked
  // prediction the server never walked (its move was replaced in the
  // server's single queued slot), then the next west send was capped
  // out of the chain and north replaced it at the server. North's
  // confirmation matches neither pending step nor the replaced pattern.
  function flushSequence(): PrewalkState {
    const pw = createPrewalk();
    beginStep(pw, { x: 98, y: 100, z: 7 }, Direction.West, 0, 454);
    confirmStep(pw, { x: 97, y: 100, z: 7 }, 20); // walked
    beginStep(pw, { x: 97, y: 100, z: 7 }, Direction.West, 150, 454); // replaced at the server
    beginStep(pw, { x: 97, y: 100, z: 7 }, Direction.West, 300, 454); // walked as one step
    confirmStep(pw, { x: 96, y: 100, z: 7 }, 474);
    return pw; // pending: a west step from 96 the server will never walk
  }

  it('glides from the screen position to a neighbour of the pending step’s origin', () => {
    const pw = flushSequence();
    const now = 1100;
    const seen = prewalkStateAt(pw, now)!;
    const north = { x: 96, y: 99, z: 7 };
    expect(confirmStep(pw, north, now)).toBe(true);
    expect(prewalkStateAt(pw, now)).toMatchObject({ x: seen.x, y: seen.y });
    expect(prewalkStateAt(pw, now + PREWALK_CATCHUP_MS)).toMatchObject({ x: 96, y: 99, moving: false });
    expect(prewalkContinuation(pw)).toEqual(north);
  });

  it('still flushes a confirmation two tiles away or on another floor', () => {
    let pw = flushSequence();
    expect(confirmStep(pw, { x: 98, y: 98, z: 7 }, 1100)).toBe(false);
    expect(pw.steps).toHaveLength(0);
    pw = flushSequence();
    expect(confirmStep(pw, { x: 96, y: 99, z: 6 }, 1100)).toBe(false);
    expect(pw.steps).toHaveLength(0);
  });
});

describe('manual diagonal prediction (#504)', () => {
  it('a diagonal sent mid-step starts after 1.5x the remainder, a straight one after the remainder', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, 400);
    beginStep(pw, ANCHOR, 4 as WalkDirection, 1200, 800);
    expect(pw.steps[1]).toMatchObject({ fromX: 101, fromY: 200, toX: 102, toY: 199, startAt: 1500, stepMs: 800 });

    const straight = createPrewalk();
    beginStep(straight, ANCHOR, Direction.East, 1000, 400);
    beginStep(straight, ANCHOR, Direction.North, 1200, 400);
    expect(straight.steps[1].startAt).toBe(1400);
  });
});
