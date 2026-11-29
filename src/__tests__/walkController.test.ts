import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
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
    const reported: Array<{ dir: Direction; now: number }> = [];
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
