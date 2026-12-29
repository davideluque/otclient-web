import { describe, expect, it } from 'vitest';
import {
  PREWALK_CATCHUP_MS,
  PREWALK_CONFIRM_GRACE_MS,
  beginRoute,
  prewalkServerTile,
  beginStep,
  cancelPrewalk,
  confirmSelfMoves,
  confirmStep,
  createPrewalk,
  flushPrewalk,
  prewalkActiveStep,
  prewalkContinuation,
  prewalkRoundTrip,
  prewalkStateAt,
  settlePrewalk,
  type PrewalkState, leaveRoute,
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
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1400);
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS)).toEqual({ x: 101, y: 200, moving: false });
  });

  it('returns null with nothing predicted — callers fall back to playout', () => {
    expect(prewalkStateAt(createPrewalk(), 1000)).toBeNull();
  });

  it('chains a banked lookahead step at the previous glide END, not its send time', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    // The controller banks the second send before the first step ends.
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1150);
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
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1150);
    confirmStep(pw, { ...ANCHOR, x: 102 }, 1830);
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
      confirmStep(pw, { x, y, z: 7 }, 1100);
      expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS)).toEqual({ x, y, moving: false });
    }
  });
});

function sampleWalk(route: boolean, stepMs: number, rtt: (i: number) => number, measured = true) {
  const pw = createPrewalk();
  if (measured) pw.roundTrips.push(rtt(0));
  const count = 20, frame = 16;
  const events: Array<{ at: number; run: () => void }> = [];
  const arrivals: number[] = [];
  let confirmed = 0, start = 0;
  if (route) beginRoute(pw, ANCHOR, Array(count).fill(Direction.East), 0, () => stepMs);
  for (let i = 0; i < count; i++) {
    if (!route) {
      // Bank one move. A late reply can keep both slots full.
      const send = Math.max(start - 50, arrivals[i - 2] ?? 0);
      events.push({ at: send, run: () => beginStep(pw, { ...ANCHOR, x: ANCHOR.x + confirmed }, Direction.East, send, stepMs) });
      start = send >= start ? send : send + 50;
    }
    const at = Math.max(start + rtt(i), arrivals[i - 1] ?? 0);
    arrivals.push(at);
    events.push({ at, run: () => {
      confirmed++;
      expect(confirmStep(pw, { ...ANCHOR, x: ANCHOR.x + confirmed }, at)).toBe(true);
    } });
    start += stepMs;
  }
  events.sort((a, b) => a.at - b.at);
  let x = 0, ahead = 0, back = 0, still = 0, longest = 0, fastest = 0;
  const frames: number[] = [];
  for (let t = 0; t <= arrivals[count - 1] + 2 * stepMs; t += frame) {
    while (events.length && events[0].at <= t) events.shift()!.run();
    settlePrewalk(pw, t, RENDER_DELAY_MS);
    const picture = prewalkStateAt(pw, t);
    const next = picture ? picture.x - ANCHOR.x : confirmed;
    frames.push(next);
    ahead = Math.max(ahead, next - confirmed);
    back = Math.max(back, x - next);
    still = t > 0 && next === x && x < count ? still + frame : 0;
    longest = Math.max(longest, still);
    fastest = Math.max(fastest, (next - x) * stepMs / frame);
    x = next;
  }
  expect(x).toBe(count);
  expect(ahead).toBeLessThanOrEqual(1);
  expect(back).toBe(0);
  expect(longest).toBe(0);
  expect(fastest).toBeLessThanOrEqual(1 + 1e-9);
  return frames;
}

for (const route of [false, true]) describe(route ? 'clicked route' : 'held direction', () => {
  for (const ms of [200, 300, 500]) {
    it.each([0, 100, 150, 200, 250, ms - 1])(`${ms} ms steps, %i ms round trip`, rtt => {
      const frames = sampleWalk(route, ms, () => rtt);
      expect(frames[1]).toBeGreaterThan(0);
      if (rtt > ms) expect(frames[5]).toBeLessThan(80 / ms);
      const delay = rtt < ms ? 0 : 4 * ms - frames[4 * ms / 16] * ms;
      for (let i = 0; i < frames.length; i++) {
        if (rtt >= ms && i * 16 < 4 * ms) continue;
        expect(frames[i]).toBeCloseTo(Math.min(20, (i * 16 - delay) / ms), 8);
      }
    });

    it(`${ms} ms steps as Wi-Fi changes between 120 and 250 ms`, () => {
      sampleWalk(route, ms, i => [120, 150, 210, 250, 190, 125][i % 6]);
    });

    it(`${ms} ms steps with a 300 ms interruption and ordered delivery afterwards`, () => {
      sampleWalk(route, ms, i => i === 7 ? 550 : 250);
    });
  }

  it('keeps moving before the first round trip has been measured', () => {
    sampleWalk(route, 200, () => 250, false);
  });
});

describe('changing course while the picture waits for a row', () => {
  const east = { ...ANCHOR, x: 101 };

  it('faces the shown step, then turns and stops on the last requested tile', () => {
    const pw = createPrewalk();
    pw.roundTrips.push(250);
    beginStep(pw, ANCHOR, 1, 0, 200);
    beginStep(pw, ANCHOR, 0, 150, 200);
    expect(prewalkActiveStep(pw, 225)).toMatchObject({ toX: 101, toY: 200 });
    const before = prewalkStateAt(pw, 250);
    confirmStep(pw, east, 250);
    expect(prewalkStateAt(pw, 250)).toEqual(before);
    expect(prewalkActiveStep(pw, 320)).toMatchObject({ toX: 101, toY: 199 });
    confirmStep(pw, { ...east, y: 199 }, 450);
    expect(prewalkStateAt(pw, 520)).toEqual({ x: 101, y: 199, moving: false });
    expect(prewalkActiveStep(pw, 520)).toBeNull();
  });

  it('plans a second click from the server tile and draws the diagonal after both earlier glides', () => {
    const pw = createPrewalk();
    pw.roundTrips.push(250);
    beginRoute(pw, ANCHOR, [1, 1, 1], 0, () => 200);
    const before = prewalkStateAt(pw, 225);
    expect(prewalkServerTile(pw, 225)).toEqual({ x: 102, y: 200 });
    beginRoute(pw, ANCHOR, [4], 225, () => 400);
    expect(prewalkStateAt(pw, 225)).toEqual(before);
    confirmStep(pw, east, 250);
    confirmStep(pw, { ...east, x: 102 }, 450);
    expect(prewalkStateAt(pw, 450)!.y).toBe(200);
    confirmStep(pw, { x: 103, y: 199, z: 7 }, 650);
    const middle = prewalkStateAt(pw, 700)!;
    expect(middle.x).toBeGreaterThan(102);
    expect(middle.x - 102).toBeCloseTo(200 - middle.y);
    expect(prewalkStateAt(pw, 900)).toEqual({ x: 103, y: 199, moving: false });
  });

  it('finishes the confirmed glide when the next step is blocked', () => {
    const pw = createPrewalk();
    pw.roundTrips.push(250);
    beginRoute(pw, ANCHOR, [1, 1, 1], 0, () => 200);
    confirmStep(pw, east, 250);
    settlePrewalk(pw, 260, RENDER_DELAY_MS);
    const before = prewalkStateAt(pw, 260);
    cancelPrewalk(pw);
    expect(prewalkStateAt(pw, 260)).toEqual(before);
    expect(prewalkStateAt(pw, 400)).toEqual({ x: 101, y: 200, moving: false });
  });

  it.each([{ ...east, z: 6 }, { ...east, x: 103 }])('drops the delayed route on a floor change or push to %o', pos => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, [1, 1, 1], 0, () => 200);
    expect(confirmStep(pw, pos, 300)).toBe(false);
    expect(prewalkStateAt(pw, 300)).toBeNull();
    expect(prewalkActiveStep(pw, 300)).toBeNull();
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

describe('confirmStep timing: a confirmation dates the START of a step (#450)', () => {
  /** Time a round trip with one step from rest, then rest again. */
  function measured(rtt = 60): PrewalkState {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.West, 0, SLOW_STEP_MS);
    confirmStep(pw, { x: 99, y: 200, z: 7 }, rtt);
    settlePrewalk(pw, 5000, RENDER_DELAY_MS);
    expect(pw.steps).toHaveLength(0);
    return pw;
  }

  it('a step from rest keeps its full glide when the confirmation lands a round trip later', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1060);
    expect(pw.steps[0]).toMatchObject({ startAt: 1000, stepMs: SLOW_STEP_MS, confirmed: true });
    expect(prewalkRoundTrip(pw)).toBe(60);
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS / 2)?.x).toBeCloseTo(100.5, 5);
  });

  it('a held walk glides every tile over the full step duration', () => {
    // 454 ms road, 60 ms round trip, each lookahead sent 105 ms before
    // its step ends: the server starts step k at 454·k on this clock.
    const pw = createPrewalk();
    const events: Array<[number, () => void]> = [];
    for (let k = 0; k < 4; k++) {
      events.push([k === 0 ? 0 : 454 * k - 105, () => beginStep(pw, ANCHOR, Direction.East, k === 0 ? 0 : 454 * k - 105, 454)]);
      events.push([454 * k + 60, () => confirmStep(pw, { x: 101 + k, y: 200, z: 7 }, 454 * k + 60)]);
    }
    events.sort((x, y) => x[0] - y[0]);
    for (let t = 0; t < 4 * 454; t += 8) {
      while (events.length > 0 && events[0][0] <= t) events.shift()![1]();
      expect(prewalkStateAt(pw, t)?.x).toBeCloseTo(100 + t / 454, 5);
    }
  });

  it('a confirmation dating the step well before its glide pulls the glide in without moving the character', () => {
    const pw = measured();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1500, SLOW_STEP_MS); // chained at 1680
    // A haste: the server started the second step at 1440, not 1680.
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1060);
    const before = prewalkStateAt(pw, 1500)!;
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 1500);
    expect(prewalkStateAt(pw, 1500)?.x).toBeCloseTo(before.x, 5);
    // The first glide, still running, finishes in the catch-up window
    // without moving the character; the second follows to the server's end.
    expect(pw.steps[0].startAt + pw.steps[0].stepMs).toBeCloseTo(1500 + PREWALK_CATCHUP_MS, 5);
    expect(pw.steps[1]).toMatchObject({ startAt: 1620, stepMs: 1440 + SLOW_STEP_MS - 1620 });
  });

  it('a slow effect ending mid-step does not leave the camera tiles behind (#688)', () => {
    // 3000 ms step from rest at 0 (20 ms RTT); speed rises to 454 ms at 100.
    const pw = measured(20);
    beginStep(pw, ANCHOR, Direction.East, 0 + 10_000, 3000);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 10_020);
    beginStep(pw, ANCHOR, Direction.East, 10_349, 454); // lookahead, chained at 13000
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 10_474); // server started it at 10454
    beginStep(pw, ANCHOR, Direction.East, 10_803, 454);
    confirmStep(pw, { x: 103, y: 200, z: 7 }, 10_928);
    const at = prewalkStateAt(pw, 11_000)!;
    // Server: on 103 since 10908. Prediction gliding into 103, not still on 100.
    expect(at.x).toBeGreaterThan(102);
    expect(at.x).toBeLessThanOrEqual(103);
  });

  it('a mid-glide pull-in keeps the rendered position and shifts the chained steps', () => {
    const pw = measured(200);
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1500, SLOW_STEP_MS); // chained at 1680
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1200);
    beginStep(pw, ANCHOR, Direction.East, 1600, SLOW_STEP_MS); // chained at 2360
    // The second step's confirmation at 1750 dates it to 1550: 130 ms lag.
    const before = prewalkStateAt(pw, 1750)!;
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 1750);
    expect(prewalkStateAt(pw, 1750)?.x).toBeCloseTo(before.x, 5);
    const second = pw.steps[1];
    expect(second.startAt + second.stepMs).toBeCloseTo(2360 - 130, 5);
    expect(pw.steps[2].startAt).toBeCloseTo(2360 - 130, 5);
  });

  it('jitter within the tolerance is not lag', () => {
    const pw = measured();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    pw.steps[0].fromRest = false;
    // The confirmation arrives 30 ms faster than the measured round trip.
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1030);
    expect(pw.steps[0]).toMatchObject({ startAt: 1000, stepMs: SLOW_STEP_MS });
  });

  it('nothing is pulled in before a round trip is measured', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1140, SLOW_STEP_MS);
    pw.steps[0].fromRest = false;
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1050);
    confirmStep(pw, { x: 102, y: 200, z: 7 }, 1100);
    expect(pw.steps.map((s) => s.startAt)).toEqual([1000, 1680]);
  });

  it('the round trip is the smallest recent sample, so a slow outlier never invents lag', () => {
    const pw = createPrewalk();
    for (const [i, rtt] of [60, 400, 70].entries()) {
      const t = 10_000 * (i + 1);
      beginStep(pw, ANCHOR, Direction.East, t, SLOW_STEP_MS);
      confirmStep(pw, { x: 101, y: 200, z: 7 }, t + rtt);
      flushPrewalk(pw);
    }
    expect(prewalkRoundTrip(pw)).toBe(60);
  });
});

describe('beginStep server queue timing', () => {
  it('a move sent in the last 50 ms of a step starts 50 ms after its send (scheduler floor)', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    beginStep(pw, ANCHOR, Direction.East, 1000 + SLOW_STEP_MS - 20, SLOW_STEP_MS);
    expect(pw.steps[1].startAt).toBe(1000 + SLOW_STEP_MS + 30);
  });

  it('a move sent after the step ended starts at its send', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, SLOW_STEP_MS);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 1060);
    beginStep(pw, ANCHOR, Direction.East, 1000 + SLOW_STEP_MS + 10, SLOW_STEP_MS);
    expect(pw.steps.at(-1)!.startAt).toBe(1000 + SLOW_STEP_MS + 10);
  });

  it('a diagonal waits 1.5× the remainder, but at least the floor', () => {
    const pw = createPrewalk();
    beginStep(pw, ANCHOR, Direction.East, 1000, 400);
    beginStep(pw, ANCHOR, 4 as WalkDirection, 1200, 800);
    expect(pw.steps[1].startAt).toBe(1200 + 300);
    const pw2 = createPrewalk();
    beginStep(pw2, ANCHOR, Direction.East, 1000, 400);
    beginStep(pw2, ANCHOR, 4 as WalkDirection, 1390, 800);
    expect(pw2.steps[1].startAt).toBe(1390 + 50);
  });
});

describe('prewalkActiveStep', () => {
  it('exposes the in-flight step and null while resting', () => {
    const pw = createPrewalk();
    expect(prewalkActiveStep(pw, 1000)).toBeNull();
    beginStep(pw, ANCHOR, Direction.North, 1000, SLOW_STEP_MS);
    confirmStep(pw, { ...ANCHOR, y: 199 }, 1100);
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
    expect(prewalkContinuation(createPrewalk(), 0)).toBeNull();
  });

  it('is the chain tail for held-direction steps', () => {
    const pw = createPrewalk();
    heldWalkEast(pw, 1000, 2);
    expect(prewalkContinuation(pw, 1000)).toEqual({ x: 102, y: 200, z: 7 });
  });

  it('skips the tail of a route that has not begun — a manual step will drop it', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, [1, 1, 2], 1000, () => SLOW_STEP_MS);
    // The server has begun the first step: the manual step chains off it,
    // confirmed or not, and not off the route's tail.
    expect(prewalkContinuation(pw, 1050)).toEqual({ x: 101, y: 200, z: 7 });
    confirmSelfMoves(pw, 1, { x: 101, y: 200, z: 7 }, 1100);
    expect(prewalkContinuation(pw, 1100)).toEqual({ x: 101, y: 200, z: 7 });
  });
});

describe('beginRoute (tap-to-walk prediction)', () => {
  it('a second route goes on from the step the server has begun, confirmed or not', () => {
    const pw = createPrewalk(), { x, y, z } = ANCHOR;
    beginRoute(pw, ANCHOR, [1, 1, 1], 1000, () => 400);
    expect(prewalkServerTile(pw, 1100)).toEqual({ x: x + 1, y });
    beginRoute(pw, ANCHOR, [2], 1100, () => 400);
    expect(pw.steps.map(s => [s.toX - x, s.toY - y, s.startAt])).toEqual([[1, 0, 1000], [1, 1, 1400]]);
    expect(confirmStep(pw, { x: x + 1, y, z }, 1200)).toBe(true);
    expect(confirmStep(pw, { x: x + 1, y: y + 1, z }, 1600)).toBe(true);
  });

  const flatStepMs = (): number => SLOW_STEP_MS;
  // east, east, south — a plain three-tile tap.
  const ROUTE: WalkDirection[] = [1, 1, 2];

  it('predicts the whole route as one continuous chained glide', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    expect(pw.steps).toHaveLength(3);
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1100);
    confirmStep(pw, { ...ANCHOR, x: 102 }, 1100 + SLOW_STEP_MS);
    // Mid-second-step: continuous motion, no per-step sends involved.
    const mid = prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 1.5);
    expect(mid?.x).toBeCloseTo(101.5, 5);
    expect(mid?.moving).toBe(true);
    confirmStep(pw, { x: 102, y: 201, z: 7 }, 1100 + 2 * SLOW_STEP_MS);
    // Route end: rests on the tapped tile.
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 3))
      .toEqual({ x: 102, y: 201, moving: false });
  });

  it('asks stepMsInto per entered tile, flagging diagonals', () => {
    const pw = createPrewalk();
    const asked: Array<{ x: number; y: number; diagonal: boolean }> = [];
    // east, then north-east (an escape move in a real route).
    beginRoute(pw, ANCHOR, [1, 4], 1000, (to, diagonal) => {
      asked.push({ x: to.x, y: to.y, diagonal });
      return diagonal ? 2 * SLOW_STEP_MS : SLOW_STEP_MS;
    });
    // The server holds each tile for the ground of the tile just entered.
    expect(asked).toEqual([
      { x: 101, y: 200, diagonal: false },
      { x: 102, y: 199, diagonal: true },
    ]);
    // The diagonal lands one tile north-east over its doubled duration.
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1100);
    confirmStep(pw, { x: 102, y: 199, z: 7 }, 1100 + SLOW_STEP_MS);
    expect(prewalkStateAt(pw, 1000 + SLOW_STEP_MS * 3))
      .toEqual({ x: 102, y: 199, moving: false });
  });

  it('a tap during a confirmed glide keeps that glide and starts the route after it (#688 review)', () => {
    const pw = createPrewalk();
    // East sent at 0 and confirmed at 20 on 454 ms road; the route is tapped at 200.
    beginStep(pw, ANCHOR, 1, 0, 454);
    confirmStep(pw, { x: 101, y: 200, z: 7 }, 20);
    const before = prewalkStateAt(pw, 199)!.x;
    beginRoute(pw, { x: 101, y: 200, z: 7 }, [2, 2], 200, () => 454);
    // No snap onto the confirmed tile: the glide keeps playing.
    expect(Math.abs(prewalkStateAt(pw, 200)!.x - before)).toBeLessThan(0.01);
    expect(prewalkStateAt(pw, 300)!.x).toBeLessThan(101);
    // The route's first step follows the glide's end.
    expect(prewalkStateAt(pw, 454)).toMatchObject({ x: 101, y: 200 });
    expect(prewalkStateAt(pw, 454 + 227)!.y).toBeCloseTo(200.5, 5);
  });

  it('a new tap replaces the predicted route like the server replaces the walk', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    beginRoute(pw, ANCHOR, [0], 1200, flatStepMs);
    // The step it has begun stays; nothing else of the old route does.
    expect(pw.steps).toHaveLength(2);
    confirmStep(pw, { ...ANCHOR, x: 101 }, 1250);
    confirmStep(pw, { x: 101, y: 199, z: 7 }, 1250 + SLOW_STEP_MS);
    expect(prewalkStateAt(pw, 1000 + 2 * SLOW_STEP_MS))
      .toEqual({ x: 101, y: 199, moving: false });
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

  it('a manual step during an unconfirmed route goes on from the step the server has begun', () => {
    const pw = createPrewalk();
    beginRoute(pw, ANCHOR, ROUTE, 1000, flatStepMs);
    // The player grabs the keyboard mid-route: the server drops the
    // route, so the prediction must not chain off the route's tail.
    beginStep(pw, ANCHOR, 2, 1300, SLOW_STEP_MS);
    expect(pw.steps).toHaveLength(2);
    expect(pw.steps[1]).toMatchObject({ fromX: 101, fromY: 200, toX: 101, toY: 201, startAt: 1000 + SLOW_STEP_MS });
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
    expect(prewalkContinuation(pw, 250)).toEqual(north);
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
    expect(prewalkContinuation(pw, now)).toEqual(north);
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

describe('leaveRoute: a manual walk that is not drawn still ends the route (#849)', () => {
  it('drops the steps the server has not begun and keeps the others', () => {
    const pw = createPrewalk();
    beginRoute(pw, { x: 100, y: 100, z: 7 }, [1, 1, 1], 1000, () => 200);
    pw.steps[0].confirmed = true;
    leaveRoute(pw, 1150);
    expect(pw.fromRoute).toBe(false);
    expect(pw.steps.map((s) => s.toX)).toEqual([101]);
    // Steps of held walking are not a route: nothing is taken from them.
    beginStep(pw, { x: 100, y: 100, z: 7 }, 1, 1300, 200);
    leaveRoute(pw, 1300);
    expect(pw.steps.map((s) => s.toX)).toEqual([101, 102]);
  });
});

