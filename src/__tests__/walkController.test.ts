import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import type { WalkDirection } from '../lib/net/common/types';
import { ClientOp } from '../lib/net/7.6/opcodes';

function makeFakes() {
  const protocol = new GameProtocol();
  const sent: number[] = [];
  let state = 'in_game';
  const client = {
    getState: () => state,
    getProtocol: () => protocol,
    send: (p: { toUint8Array(): Uint8Array }) => { sent.push(p.toUint8Array()[0]); },
  } as unknown as GameClient;
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  return { client, world, sent, setState: (s: string) => { state = s; } };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createWalkController (one-step lookahead)', () => {
  it('sends the first sampled press and rejects stale repeats between controller frames', () => {
    const { client, world, sent } = makeFakes();
    let physical: Direction | null = Direction.South;
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.South,
      canRepeat: dir => physical === dir,
    });
    try {
      physical = null; // The frame saw the press; the stick was released before the walk timer read it.
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.MoveSouth]);
      world.selfSteps++;
      vi.advanceTimersByTime(400); // Several eligible walk ticks, still on the same gamepad frame.
      expect(sent).toEqual([ClientOp.MoveSouth]);
    } finally { walker.destroy(); }
  });

  it('banks exactly one lookahead move and never a third', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25,
    });

    vi.advanceTimersByTime(30);
    expect(sent).toEqual([ClientOp.MoveEast]); // first send, immediate

    // The lookahead waits until it must leave to reach the server before
    // the first step's last 50 ms (300 ms fallback step: 195 ms after the
    // first send, less a tick and the jitter margin)…
    vi.advanceTimersByTime(150);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(50);
    expect(sent).toHaveLength(2);

    // …and with two outstanding, nothing more is sent.
    vi.advanceTimersByTime(400);
    expect(sent).toHaveLength(2);

    // The first confirmation leaves the lookahead in the server's single
    // move slot: a refill now would replace it and lose a step (#449).
    world.selfSteps = 1;
    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2);
    // Once the lookahead walks too, the slot is free again.
    world.selfSteps = 2;
    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(3);

    held = null;
    world.selfSteps = 3;
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(3); // release: pipeline drains, no new sends

    walker.destroy();
  });

  it('a Wi-Fi style confirmation burst drains both outstanding sends at once', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, tickMs: 25,
    });
    vi.advanceTimersByTime(250); // first + lookahead out
    expect(sent).toHaveLength(2);

    world.selfSteps = 2; // both confirmations arrive together
    vi.advanceTimersByTime(30);
    // An ACK doesn't send on its own: the next move still waits for the
    // end of the step the lookahead started (325–625 ms on the send clock).
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(50);
    expect(sent).toHaveLength(3);

    walker.destroy();
  });

  it('reports every send through onStepSent with its timestamp', () => {
    const { client, world, sent } = makeFakes();
    const reported: Array<{ dir: WalkDirection; now: number }> = [];
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, tickMs: 25,
      onStepSent: (dir, now) => reported.push({ dir, now }),
    });
    vi.advanceTimersByTime(250); // first + lookahead out
    expect(sent).toHaveLength(2);
    expect(reported).toHaveLength(2);
    expect(reported.every((r) => r.dir === Direction.East)).toBe(true);
    // The lookahead is reported at its own (later) send time — the
    // prediction chain relies on real send timestamps.
    expect(reported[1].now).toBeGreaterThan(reported[0].now);

    world.selfSteps = 2;
    vi.advanceTimersByTime(30);
    expect(reported).toHaveLength(2);
    vi.advanceTimersByTime(250);
    expect(reported).toHaveLength(3); // the next lookahead is reported too

    walker.destroy();
  });

  it('flushes the whole pipeline on timeout — no stale queued move survives', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.North, tickMs: 25, stepTimeoutMs: 300,
    });

    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(2); // first + lookahead, none confirmed

    // No confirmation (blocked tile): after the timeout the controller
    // flushes both and tries fresh instead of wedging.
    vi.advanceTimersByTime(200);
    expect(sent.length).toBeGreaterThanOrEqual(3);

    walker.destroy();
  });

  it('goes quiet outside in_game and clears its pipeline', () => {
    const { client, world, sent, setState } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.South, tickMs: 25,
    });

    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(1);

    setState('disconnected');
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(1);

    walker.destroy();
  });

  it('stops ticking after destroy', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.West, tickMs: 25,
    });
    walker.destroy();
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(0);
  });
});

describe('createWalkController cancel (server 0xB5)', () => {
  it('clears each rejected send and suppresses re-sends into the wall for 250ms', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, tickMs: 25,
    });

    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(2); // first + lookahead, none confirmed

    // The server rejects both moves, one 0xB5 each.
    walker.cancel();
    walker.cancel();
    // Still held into the wall: quiet — no send→0xB5→send loop…
    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2);
    // …but the flush freed both slots, so once the window elapses a
    // retry goes out long before the 800ms step timeout would have.
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(3);

    walker.destroy();
  });

  it('suppresses a diagonal held into a wall although 0xB5 reports a cardinal facing', () => {
    const { client, world, sent } = makeFakes();
    // 4 = north-east (opcode 0x6A). The server rejects it with its facing, north.
    const walker = createWalkController({
      client, world, getHeldDirection: () => 4, tickMs: 25, stepMs: () => 200,
    });

    vi.advanceTimersByTime(30);
    expect(sent).toEqual([0x6a]);
    walker.cancel();
    // Still held into the wall: quiet for the whole suppression window…
    vi.advanceTimersByTime(240);
    expect(sent).toEqual([0x6a]);
    // …then one retry, not one per round trip.
    vi.advanceTimersByTime(40);
    expect(sent).toEqual([0x6a, 0x6a]);

    walker.destroy();
  });

  it('a cancel answers the oldest send: a newer move already on its way is not sent again (#688)', () => {
    // 40 ms RTT, 454 ms road: east into a wall at 0, north pressed at 25.
    // East's 0xB5 lands after north left; the server still walks north.
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25, stepMs: () => 454,
    });

    vi.advanceTimersByTime(25); // east
    held = Direction.North;
    vi.advanceTimersByTime(25); // north
    expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveNorth]);
    walker.cancel(); // 0xB5 carries the facing, not the wall
    vi.advanceTimersByTime(25);
    world.playerY--; world.selfSteps++; // north walks
    vi.advanceTimersByTime(15);
    held = null; // a 65 ms tap
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveNorth]);

    walker.destroy();
  });

  it('suppresses the rejected direction even when 0xB5 reports another facing (#688)', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, tickMs: 25, stepMs: () => 454,
    });
    vi.advanceTimersByTime(25);
    for (let t = 0; t < 8; t++) {
      // Every send into the wall is rejected 25 ms later, facing north.
      if (sent.length > t) walker.cancel();
      vi.advanceTimersByTime(25);
    }
    expect(sent).toEqual([ClientOp.MoveEast]); // quiet for the 250 ms window
    walker.destroy();
  });

  it('a held-direction change lifts the suppression immediately', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25,
    });

    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(2);

    walker.cancel();
    walker.cancel();
    held = Direction.North; // turned away from the wall: a new press
    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(3); // no 250ms wait, no lookahead spacing
    expect(sent[2]).toBe(ClientOp.MoveNorth);

    walker.destroy();
  });

  it('cancel with nothing outstanding is harmless and still rate-limits', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = null;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25,
    });

    vi.advanceTimersByTime(100);
    walker.cancel();
    expect(sent).toHaveLength(0);

    // Nothing was ever sent, so there is no wall direction to suppress:
    // a fresh hold starts walking immediately.
    held = Direction.South;
    vi.advanceTimersByTime(30);
    expect(sent).toEqual([ClientOp.MoveSouth]);

    walker.destroy();
  });
});

describe.each([10, 60])('a confirmation after %i ms', delay => {
  it.each([60, 100, 130, 160])('sends one move for a %i ms tap starting just after a tick', holdMs => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held,
      onStepSent: () => { setTimeout(() => { world.selfSteps++; }, delay); },
    });
    try {
      vi.advanceTimersByTime(holdMs);
      held = null;
      vi.advanceTimersByTime(700);
      expect(sent).toEqual([ClientOp.MoveEast]);
    } finally { walker.destroy(); }
  });
});

it.each([150, 240, 500])('retains the executed cadence for a held direction at a %i ms step', stepMs => {
  const { client, world } = makeFakes();
  const executed: number[] = [];
  const server = createMockWalker((_dir, at) => {
    executed.push(at);
    setTimeout(() => { world.selfSteps++; }, 30);
  }, () => stepMs);
  const walker = createWalkController({
    client, world, getHeldDirection: () => Direction.East, stepMs: () => stepMs,
    onStepSent: () => { setTimeout(() => server.request('east'), 30); },
  });
  try {
    vi.advanceTimersByTime(6000);
    expect(executed.length).toBeGreaterThanOrEqual(Math.floor(6000 / stepMs) - 1);
    const gaps = executed.slice(1).map((at, i) => at - executed[i]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(stepMs + 25);
    // Allow at most one client tick of cumulative delay over the entire
    // hold, including the server scheduler's 50 ms minimum on startup.
    expect((executed.at(-1)! - executed[0]) - gaps.length * stepMs).toBeLessThanOrEqual(25);
  } finally {
    walker.destroy();
    server.destroy();
  }
});

describe('terrain and measured link latency determine the follow-up window', () => {
  it.each([
    // The first send leaves at 25 ms and walks on arrival, so the one-way
    // delay shifts its step and the follow-up's arrival alike: only the
    // terrain moves the follow-up (end − 50 ms floor − tick − 30 ms margin).
    { stepMs: 240, rtt: 10, secondAt: 175 }, { stepMs: 240, rtt: 60, secondAt: 175 },
    { stepMs: 500, rtt: 10, secondAt: 425 }, { stepMs: 500, rtt: 60, secondAt: 425 },
  ])('delays the next send on $stepMs ms terrain with a $rtt ms first ACK', ({stepMs, rtt, secondAt}) => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.North, stepMs: () => stepMs,
      onStepSent: () => { setTimeout(() => { world.selfSteps++; }, rtt); },
    });
    try {
      vi.advanceTimersByTime(secondAt - 1);
      expect(sent).toEqual([ClientOp.MoveNorth]);
      vi.advanceTimersByTime(1);
      expect(sent).toEqual([ClientOp.MoveNorth, ClientOp.MoveNorth]);
    } finally { walker.destroy(); }
  });

  it.each([false, true])('holds a 350 ms cadence under deterministic Wi-Fi jitter, precise=%s', precise => {
    const { client, world } = makeFakes();
    const executed: number[] = [];
    const delays = [18, 35, 30, 42, 22, 36, 28, 24];
    let phase = 0;
    const networkDelay = () => delays[phase++ % delays.length];
    const server = createMockWalker((_dir, at) => {
      executed.push(at);
      setTimeout(() => { world.selfSteps++; }, networkDelay());
    }, () => 350, { preciseDeadlines: precise });
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, stepMs: () => 350,
      onStepSent: () => { setTimeout(() => server.request('east'), networkDelay()); },
    });
    try {
      vi.advanceTimersByTime(8000);
      expect(executed).toHaveLength(23);
      expect((executed.at(-1)! - executed[0]) / (executed.length - 1)).toBe(350);
    } finally { walker.destroy(); server.destroy(); }
  });
});


it('resamples speed during a hold when a slowing effect expires', () => {
  const {client, world, sent} = makeFakes();
  let duration = 3000;
  const walker = createWalkController({client, world, getHeldDirection: () => Direction.East, stepMs: () => duration,
    onStepSent: () => { setTimeout(() => { world.selfSteps++; }, 10); }});
  try {
    vi.advanceTimersByTime(100);
    duration = 450;
    vi.advanceTimersByTime(360);
    expect(sent).toHaveLength(2);
  } finally { walker.destroy(); }
});

it.each(['manual', 'follow'])('protects the server queue after a %s step when a slow effect starts', source => {
  const {client, world, sent} = makeFakes();
  let held: Direction | null = source === 'manual' ? Direction.North : null;
  let duration = 200;
  const walker = createWalkController({client, world, getHeldDirection: () => held, stepMs: () => duration});
  try {
    vi.advanceTimersByTime(25);
    world.selfSteps++;
    held = null;
    vi.advanceTimersByTime(25);
    duration = 800;
    vi.advanceTimersByTime(200);
    held = Direction.East;
    vi.advanceTimersByTime(25);
    held = null;
    vi.advanceTimersByTime(25);
    held = Direction.South;
    vi.advanceTimersByTime(25);
    expect(sent.slice(source === 'manual' ? 1 : 0)).toEqual([ClientOp.MoveEast]);
    world.selfSteps++;
    vi.advanceTimersByTime(25);
    expect(sent.at(-1)).toBe(ClientOp.MoveSouth);
  } finally { walker.destroy(); }
});

describe('manual diagonal steps (#504)', () => {
  const NE = 4 as WalkDirection;
  const names = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'] as const;

  it('sends the diagonal opcode and waits out the doubled step before the lookahead', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => NE, stepMs: () => 300,
      onStepSent: () => { setTimeout(() => { world.selfSteps++; }, 30); },
    });
    try {
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.MoveNorthEast]);
      // A straight 300 ms step would bank the lookahead by ~175 ms; a
      // diagonal holds its tile for 600 ms, so the follow-up waits.
      vi.advanceTimersByTime(400);
      expect(sent).toEqual([ClientOp.MoveNorthEast]);
      vi.advanceTimersByTime(200);
      expect(sent).toEqual([ClientOp.MoveNorthEast, ClientOp.MoveNorthEast]);
    } finally { walker.destroy(); }
  });

  it('a released diagonal tap is one step and nothing follows', () => {
    const { client, world, sent } = makeFakes();
    let held: WalkDirection | null = NE;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, stepMs: () => 300,
      onStepSent: () => { setTimeout(() => { world.selfSteps++; }, 30); },
    });
    try {
      vi.advanceTimersByTime(25);
      held = null;
      vi.advanceTimersByTime(2000);
      expect(sent).toEqual([ClientOp.MoveNorthEast]);
    } finally { walker.destroy(); }
  });

  it('a flick back to the straight walk still takes its one diagonal step', () => {
    const { client, world, sent } = makeFakes();
    let held: WalkDirection | null = Direction.North;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, stepMs: () => 300,
      onStepSent: () => { setTimeout(() => { world.selfSteps++; }, 30); },
    });
    try {
      vi.advanceTimersByTime(240); // first north out, lookahead banked
      expect(sent).toEqual([ClientOp.MoveNorth, ClientOp.MoveNorth]);
      held = NE; // the right stick flicks while both moves are still outstanding
      vi.advanceTimersByTime(25);
      held = Direction.North;
      vi.advanceTimersByTime(1500);
      expect(sent.slice(0, 3)).toEqual([ClientOp.MoveNorth, ClientOp.MoveNorth, ClientOp.MoveNorthEast]);
      expect(sent.slice(3).every((op) => op === ClientOp.MoveNorth)).toBe(true);
    } finally { walker.destroy(); }
  });

  it('holds a diagonal walk at the server pace of two step times per tile', () => {
    const { client, world } = makeFakes();
    const executed: number[] = [];
    const server = createMockWalker((_dir, at) => {
      executed.push(at);
      setTimeout(() => { world.selfSteps++; }, 30);
    }, () => 300);
    const walker = createWalkController({
      client, world, getHeldDirection: () => NE, stepMs: () => 300,
      onStepSent: (dir) => { setTimeout(() => server.request(names[dir]), 30); },
    });
    try {
      vi.advanceTimersByTime(6000);
      const gaps = executed.slice(1).map((at, i) => at - executed[i]);
      expect(gaps.length).toBeGreaterThanOrEqual(8);
      // Never faster than the server allows, and no stall beyond a tick.
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(600);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(600 + 50);
    } finally { walker.destroy(); server.destroy(); }
  });
});

describe('the lookahead is decided near the end of the step (#449)', () => {
  /** The real controller against the Jamera pacing mock; durations by destination tile. */
  function run(opts: { stepMs: (x: number) => number; oneWay: number; held: (t: number) => Direction | null; ms: number }) {
    const { client, world } = makeFakes();
    const executed: Array<{ x: number; at: number }> = [];
    let serverX = world.playerX;
    const server = createMockWalker((_dir, at) => {
      serverX++;
      executed.push({ x: serverX, at });
      setTimeout(() => { world.playerX++; world.selfSteps++; }, opts.oneWay);
    }, () => opts.stepMs(serverX));
    const t0 = performance.now();
    const walker = createWalkController({
      client, world, getHeldDirection: () => opts.held(performance.now() - t0),
      stepMs: (tile) => opts.stepMs(tile.x),
      onStepSent: () => { setTimeout(() => server.request('east'), opts.oneWay); },
    });
    try {
      vi.advanceTimersByTime(opts.ms);
    } finally { walker.destroy(); server.destroy(); }
    return executed;
  }

  it.each([
    { stepMs: 300, hold: 165 }, { stepMs: 454, hold: 315 }, { stepMs: 681, hold: 540 },
  ])('a $hold ms tap at a $stepMs ms step walks one tile', ({ stepMs, hold }) => {
    for (const oneWay of [5, 30, 60]) {
      for (const phase of [1, 12, 24]) {
        const steps = run({
          stepMs: () => stepMs, oneWay, ms: hold + phase + 2000,
          held: (t) => t >= phase && t < phase + hold ? Direction.East : null,
        });
        expect({ oneWay, phase, steps: steps.length }).toEqual({ oneWay, phase, steps: 1 });
      }
    }
  });

  it('a hold just past the decision point walks on without a pause', () => {
    // 454 ms step: the decision is at 454 − 50 − 25 − 30 = 349 ms.
    const steps = run({ stepMs: () => 454, oneWay: 30, ms: 3000, held: (t) => t < 380 ? Direction.East : null });
    expect(steps).toHaveLength(2);
    expect(steps[1].at - steps[0].at).toBe(454);
  });

  it.each([5, 40, 90])('a held walk across road and grass waits exactly each entered tile, %i ms one way', (oneWay) => {
    // Odd x is grass (681 ms at speed 220), even x is road (454 ms): the
    // server holds each tile for the ground of the tile just entered.
    const ground = (x: number): number => (x % 2 ? 681 : 454);
    const steps = run({ stepMs: ground, oneWay, ms: 6000, held: () => Direction.East });
    expect(steps.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i].at - steps[i - 1].at).toBe(ground(steps[i - 1].x));
    }
  });

  it('a fast character keeps walking without gaps where the tap floor binds', () => {
    const steps = run({ stepMs: () => 190, oneWay: 20, ms: 3000, held: () => Direction.East });
    const gaps = steps.slice(1).map((s, i) => s.at - steps[i].at);
    expect(gaps.length).toBeGreaterThanOrEqual(14);
    expect(Math.max(...gaps)).toBe(190);
  });
});

it.each([[325, 275], [425, 280]])('a %i ms latency spike does not make the next %i ms tap walk twice (#688)', (spike, tapMs) => {
  // From-rest confirmations of 25, `spike` and 25 ms, then a tap on 454 ms road.
  const { client, world, sent } = makeFakes();
  const delays = [25, spike, 25, 25];
  let held: Direction | null = null;
  const walker = createWalkController({
    client, world, getHeldDirection: () => held, stepMs: () => 454,
    onStepSent: () => { setTimeout(() => { world.selfSteps++; }, delays.shift() ?? 25); },
  });
  try {
    for (let i = 0; i < 3; i++) {
      held = Direction.East;
      vi.advanceTimersByTime(60);
      held = null;
      vi.advanceTimersByTime(1500);
    }
    expect(sent).toHaveLength(3);
    held = Direction.East;
    vi.advanceTimersByTime(tapMs);
    held = null;
    vi.advanceTimersByTime(1500);
    expect(sent).toHaveLength(4);
  } finally { walker.destroy(); }
});

it('a server-driven diagonal holds its tile twice as long before a manual tap is sent behind it (#688)', () => {
  const { client, world, sent } = makeFakes();
  let held: Direction | null = null;
  const walker = createWalkController({ client, world, getHeldDirection: () => held, stepMs: () => 454 });
  try {
    vi.advanceTimersByTime(25);
    world.playerX++; world.playerY--; world.selfSteps++; // follow walked north-east: 908 ms
    vi.advanceTimersByTime(475);
    held = Direction.East; // tapped mid-step: queued at the server
    vi.advanceTimersByTime(50);
    held = Direction.South; // a second tap must not replace the first
    vi.advanceTimersByTime(50);
    held = null;
    vi.advanceTimersByTime(25);
    expect(sent).toEqual([ClientOp.MoveEast]);
  } finally { walker.destroy(); }
});

it('a teleport counts as a step, as on the server', () => {
  const { client, world, sent } = makeFakes();
  let held: Direction | null = Direction.East;
  const walker = createWalkController({ client, world, getHeldDirection: () => held, stepMs: () => 454 });
  try {
    vi.advanceTimersByTime(25); // east at 25
    world.playerX++; world.selfSteps++; // confirmed at 50: a 25 ms round trip
    vi.advanceTimersByTime(25);
    held = null;
    world.playerX = 300; world.playerY = 300; // full map description at 75: the server stepped at ~50
    vi.advanceTimersByTime(25);
    held = Direction.North; // sent at 100, queued until the teleport's step ends (~504)
    vi.advanceTimersByTime(25);
    expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveNorth]);
    vi.advanceTimersByTime(400);
    world.playerY--; world.selfSteps++; // north walks at ~504
    // Its lookahead follows that step, not the stale east schedule.
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(125);
    expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveNorth, ClientOp.MoveNorth]);
  } finally { walker.destroy(); }
});
