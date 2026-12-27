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

  it('walks every tap it never saw held, also right after a held press the same way', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    let taps: WalkDirection[] = [];
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, stepMs: () => 100,
      canRepeat: dir => held === dir,
      takeTaps: () => taps.splice(0),
    });
    try {
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.MoveEast]);
      // One stall: East released, tapped again, then North tapped.
      held = null;
      taps = [Direction.East, Direction.North];
      for (let i = 0; i < 4; i++) {
        world.selfSteps = sent.length;
        vi.advanceTimersByTime(400);
      }
      expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveEast, ClientOp.MoveNorth]);
      // Tapped, then pressed again and still held: the tap walks first.
      held = Direction.South;
      taps = [Direction.East];
      vi.advanceTimersByTime(25);
      world.selfSteps = sent.length;
      vi.advanceTimersByTime(400);
      expect(sent.slice(3, 5)).toEqual([ClientOp.MoveEast, ClientOp.MoveSouth]);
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

    // The lookahead goes out only after the prequeue spacing…
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(60);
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
    vi.advanceTimersByTime(200); // first + lookahead out
    expect(sent).toHaveLength(2);

    world.selfSteps = 2; // both confirmations arrive together
    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(2); // an ACK doesn't restart the send clock
    vi.advanceTimersByTime(100);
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
    vi.advanceTimersByTime(200); // first + lookahead out
    expect(sent).toHaveLength(2);
    expect(reported).toHaveLength(2);
    expect(reported.every((r) => r.dir === Direction.East)).toBe(true);
    // The lookahead is reported at its own (later) send time — the
    // prediction chain relies on real send timestamps.
    expect(reported[1].now).toBeGreaterThan(reported[0].now);

    world.selfSteps = 2;
    vi.advanceTimersByTime(30);
    expect(reported).toHaveLength(2);
    vi.advanceTimersByTime(100);
    expect(reported).toHaveLength(3); // spaced refill reported too

    walker.destroy();
  });

  it('flushes the whole pipeline on timeout — no stale queued move survives', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.North, tickMs: 25, stepTimeoutMs: 300,
    });

    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2); // first + lookahead, никто confirmed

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
  it('flushes the pipeline and suppresses re-sends into the wall for 250ms', () => {
    const { client, world, sent } = makeFakes();
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, tickMs: 25,
    });

    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2); // first + lookahead, none confirmed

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
    walker.cancel(Direction.North);
    // Still held into the wall: quiet for the whole suppression window…
    vi.advanceTimersByTime(240);
    expect(sent).toEqual([0x6a]);
    // …then one retry, not one per round trip.
    vi.advanceTimersByTime(40);
    expect(sent).toEqual([0x6a, 0x6a]);

    walker.destroy();
  });

  it('suppresses the wire direction, not a newer lookahead direction', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25,
    });

    vi.advanceTimersByTime(150); // first send goes out east
    held = Direction.North;
    vi.advanceTimersByTime(50); // lookahead goes out north
    expect(sent).toHaveLength(2);

    // The wall was east — the 0xB5 carries east even though the last
    // SENT direction was north. North must not be stalled.
    walker.cancel(Direction.East);
    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(2); // ordinary minimum spacing still applies
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(3);
    expect(sent[2]).toBe(ClientOp.MoveNorth);

    walker.destroy();
  });

  it('a held-direction change lifts the suppression immediately', () => {
    const { client, world, sent } = makeFakes();
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, tickMs: 25,
    });

    vi.advanceTimersByTime(200);
    expect(sent).toHaveLength(2);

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
    { stepMs: 240, rtt: 10, secondAt: 175 }, { stepMs: 240, rtt: 60, secondAt: 175 },
    { stepMs: 500, rtt: 10, secondAt: 400 }, { stepMs: 500, rtt: 60, secondAt: 375 },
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
      vi.advanceTimersByTime(200); // first north out, lookahead banked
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

describe('walking into something solid (#849)', () => {
  const solidEastOf = (x: number) => (to: { x: number; y: number }) => to.x === x + 1 && to.y === 100;

  it('turns the character towards it, still asks the server, and says that no step should be drawn', () => {
    const { client, world, sent } = makeFakes();
    const drawn: boolean[] = [];
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, facing: () => Direction.South,
      solidAhead: solidEastOf(100), onStepSent: (_dir, _now, solid) => drawn.push(!solid),
    });
    try {
      vi.advanceTimersByTime(25);
      held = null;
      expect(sent).toEqual([ClientOp.TurnEast, ClientOp.MoveEast]);
      expect(drawn).toEqual([false]);
    } finally { walker.destroy(); }
  });

  it('does not turn a character that faces it already, and turns once while it is held', () => {
    const { client, world, sent } = makeFakes();
    let facing: number = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, facing: () => facing, solidAhead: solidEastOf(100),
    });
    try {
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.MoveEast]);
      // The server refuses; the facing it reports is the old one for a moment. Held on, it is asked again.
      facing = Direction.South;
      walker.cancel(Direction.South);
      vi.advanceTimersByTime(200);
      expect(sent).toEqual([ClientOp.MoveEast, ClientOp.TurnEast, ClientOp.MoveEast]);
      walker.cancel(Direction.South);
      vi.advanceTimersByTime(600);
      expect(sent.filter((op) => op === ClientOp.TurnEast)).toHaveLength(1);
      expect(sent.filter((op) => op === ClientOp.MoveEast).length).toBeGreaterThan(2);
    } finally { walker.destroy(); }
  });

  it('a free tile is walked as before: no turn, and the step is drawn at once', () => {
    const { client, world, sent } = makeFakes();
    const drawn: boolean[] = [];
    let held: Direction | null = Direction.West;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, facing: () => Direction.South,
      solidAhead: solidEastOf(100), onStepSent: (_dir, _now, solid) => drawn.push(!solid),
    });
    try {
      vi.advanceTimersByTime(25);
      held = null;
      expect(sent).toEqual([ClientOp.MoveWest]);
      expect(drawn).toEqual([true]);
    } finally { walker.destroy(); }
  });

  it('looks from where the running step ends, and does not turn the character in the middle of a step', () => {
    const { client, world, sent } = makeFakes();
    const drawn: boolean[] = [];
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, facing: () => Direction.South, tickMs: 25,
      solidAhead: solidEastOf(101), onStepSent: (_dir, _now, solid) => drawn.push(!solid),
    });
    try {
      vi.advanceTimersByTime(200); // The first step and the one banked behind it.
      expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveEast]);
      expect(drawn).toEqual([true, false]);
    } finally { walker.destroy(); }
  });

  it('a slow answer: the step banked behind one into a wall is not drawn either', () => {
    const { client, world, sent } = makeFakes();
    const drawn: boolean[] = [];
    // One tile of wall; the tile behind it is free.
    const walker = createWalkController({
      client, world, getHeldDirection: () => Direction.East, facing: () => Direction.East, tickMs: 25,
      solidAhead: solidEastOf(100), onStepSent: (_dir, _now, solid) => drawn.push(!solid),
    });
    try {
      vi.advanceTimersByTime(200);
      expect(sent).toEqual([ClientOp.MoveEast, ClientOp.MoveEast]);
      expect(drawn).toEqual([false, false]);
    } finally { walker.destroy(); }
  });

  it('turns again when the character has walked another way in between', () => {
    const { client, world, sent } = makeFakes();
    let facing: number = Direction.South;
    let held: Direction | null = Direction.East;
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, facing: () => facing,
      solidAhead: (to) => to.x === 101, stepMs: () => 100,
    });
    try {
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.TurnEast, ClientOp.MoveEast]);
      walker.cancel(Direction.East);
      // One step north along the wall, then east again, all within a second.
      held = Direction.North;
      vi.advanceTimersByTime(25);
      world.playerY--;
      world.selfSteps++;
      facing = Direction.North;
      held = null;
      vi.advanceTimersByTime(300);
      held = Direction.East;
      vi.advanceTimersByTime(25);
      expect(sent).toEqual([ClientOp.TurnEast, ClientOp.MoveEast, ClientOp.MoveNorth, ClientOp.TurnEast, ClientOp.MoveEast]);
    } finally { walker.destroy(); }
  });

  describe('refused although it looks free (#949)', () => {
    /** The server refuses every step east and answers after 50 ms, with the way the character faces there. */
    const refusing = (refuse: () => boolean = () => true) => {
      const { client, world, sent } = makeFakes();
      const drawn: boolean[] = [], refusals: { x: number; y: number }[] = [], faced: number[] = [];
      let facing: number = Direction.South, remembered = false;
      const send = client.send.bind(client);
      client.send = ((packet: Parameters<typeof send>[0]) => {
        send(packet);
        const op = sent[sent.length - 1];
        if (op === ClientOp.TurnEast) setTimeout(() => { facing = Direction.East; }, 50);
        else if (refuse()) setTimeout(() => walker.cancel(facing as WalkDirection, true), 50);
        return true;
      }) as typeof client.send;
      const walker = createWalkController({
        client, world, getHeldDirection: () => Direction.East, facing: () => facing,
        solidAhead: () => remembered, onRefused: at => { refusals.push(at); remembered = true; },
        onStepSent: (_dir, _now, solid) => { drawn.push(!solid); faced.push(facing); },
      });
      return { walker, world, sent, drawn, refusals, faced };
    };

    it('held on, only the first step is drawn, and the character turns there and stays so', () => {
      const t = refusing();
      try {
        vi.advanceTimersByTime(3000);
        expect(t.refusals[0]).toEqual({ x: 101, y: 100, z: 7 });
        expect(t.drawn.length).toBeGreaterThan(5); // The server is still asked.
        expect(t.drawn.filter(Boolean)).toHaveLength(1);
        expect(t.sent.filter(op => op === ClientOp.TurnEast)).toHaveLength(1);
        expect(new Set(t.faced.slice(2))).toEqual(new Set([Direction.East]));
      } finally { t.walker.destroy(); }
    });

    it('means the tile of the step that failed, not of one that has just been made', () => {
      const { client, world } = makeFakes(), refusals: { x: number; y: number }[] = [];
      const walker = createWalkController({ client, world, getHeldDirection: () => Direction.East, onRefused: at => refusals.push(at) });
      try {
        vi.advanceTimersByTime(200); // Two steps are out.
        // One packet: the first step is made, the second refused.
        world.playerX++;
        world.selfSteps++;
        walker.cancel(Direction.East, true);
        expect(refusals).toEqual([{ x: 102, y: 100, z: 7 }]);
        // Nothing is out any more: this one ended a route or a chase.
        walker.cancel(Direction.East, true);
        expect(refusals).toHaveLength(1);
      } finally { walker.destroy(); }
    });

    it('says nothing about the tile when the cancel only ended a route, or the character may not move', () => {
      const t = refusing(() => false);
      try {
        vi.advanceTimersByTime(100); // The first step is out: on the server it ends a tap-to-walk route.
        t.walker.cancel(Direction.South);
        expect(t.refusals).toEqual([]);
        vi.advanceTimersByTime(1000);
        expect(t.drawn.length).toBeGreaterThan(1);
        expect(t.drawn).not.toContain(false);
      } finally { t.walker.destroy(); }
    });
  });

  it('a diagonal into something solid turns nowhere', () => {
    const { client, world, sent } = makeFakes();
    let held: WalkDirection | null = 5; // south-east
    const walker = createWalkController({
      client, world, getHeldDirection: () => held, facing: () => Direction.North, solidAhead: () => true,
    });
    try {
      vi.advanceTimersByTime(25);
      held = null;
      expect(sent).toEqual([ClientOp.MoveSouthEast]);
    } finally { walker.destroy(); }
  });
});
