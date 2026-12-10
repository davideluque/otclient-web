import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker, type MockDirection } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import type { WalkDirection } from '../lib/net/common/types';
import { beginStep, confirmSelfMoves, createPrewalk, setConfirmStepObserver, settlePrewalk } from '../lib/render/motion/prewalk';
import { createTapTracker } from '../lib/playtest/instruments';

// #449: the real walk controller against the Jamera pacing mock (one
// replaceable queued move per player), the pre-walk chain the renderer
// keeps, and the playtest tap instrument fed exactly as main.ts feeds it.

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); setConfirmStepObserver(null); });

const NAMES: MockDirection[] = ['north', 'east', 'south', 'west'];
const DELTA = [[0, -1], [1, 0], [0, 1], [-1, 0]];

interface Press { dir: Direction; at: number; hold: number }

function play(presses: Press[], stepMs: number, oneWay: number) {
  const protocol = new GameProtocol();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
  const server = { x: 100, y: 100 };
  const pw = createPrewalk();
  const confirms: string[] = [];
  setConfirmStepObserver((r) => confirms.push(r));
  const taps: Array<Record<string, unknown>> = [];
  const tracker = createTapTracker({ steps: () => world.selfSteps, emit: (d) => taps.push(d) });
  const mock = createMockWalker((name) => {
    const [dx, dy] = DELTA[NAMES.indexOf(name)];
    server.x += dx; server.y += dy;
    const pos = { x: server.x, y: server.y, z: 7 };
    setTimeout(() => {
      world.playerX = pos.x; world.playerY = pos.y; world.selfSteps++;
      confirmSelfMoves(pw, 1, pos, performance.now());
    }, oneWay);
  }, () => stepMs);
  const t0 = performance.now();
  const held = (): Direction | null => {
    const t = performance.now() - t0;
    return presses.find((p) => t >= p.at && t < p.at + p.hold)?.dir ?? null;
  };
  let sends = 0;
  const dirs: WalkDirection[] = [];
  const walker = createWalkController({
    client, world, stepMs: () => stepMs,
    getHeldDirection: () => { const d = held(); tracker.sample(d, 'pad', performance.now()); return d; },
    onBlocked: (gate) => tracker.blocked(gate),
    onStepSent: (dir, now) => {
      sends++;
      dirs.push(dir);
      tracker.sent();
      beginStep(pw, { x: world.playerX, y: world.playerY, z: 7 }, dir, now, stepMs);
      setTimeout(() => mock.request(NAMES[dir]), oneWay);
    },
  });
  // The renderer's per-frame settle: an unconfirmed prediction that
  // expires snaps the player back to the server's tile.
  let snaps = 0;
  const frame = setInterval(() => {
    const pending = pw.steps.some((s) => !s.confirmed);
    settlePrewalk(pw, performance.now(), 200);
    if (pending && pw.steps.length === 0) snaps++;
  }, 16);
  vi.advanceTimersByTime(Math.max(...presses.map((p) => p.at + p.hold)) + 4000);
  walker.destroy(); mock.destroy(); clearInterval(frame);
  const count = (r: string) => confirms.filter((x) => x === r).length;
  return { sends, dirs, steps: world.selfSteps, flush: count('flush'), snaps, taps };
}

const tap = (hold: number, at = 7): Press => ({ dir: Direction.East, at, hold });

describe('one tap, one step (#449)', () => {
  describe.each([454, 681])('at a %i ms step', (stepMs) => {
    it.each([50, 100, 143, 200, 300])('a %i ms tap from rest sends one move and walks one tile', (hold) => {
      for (const oneWay of [10, 40]) {
        for (const phase of [1, 7, 13, 24]) {
          const r = play([tap(hold, phase)], stepMs, oneWay);
          expect({ hold, oneWay, phase, sends: r.sends, steps: r.steps }).toEqual({ hold, oneWay, phase, sends: 1, steps: 1 });
          expect(r.taps).toMatchObject([{ holdMs: expect.any(Number), sends: 1, steps: 1 }]);
        }
      }
    });
  });

  it('taps in quick succession each send one move and each walk one tile', () => {
    // Six 100 ms taps 250 ms apart at a 454 ms step: faster than the
    // character walks, so taps must wait for the server's queue to free
    // instead of replacing a queued move or being swallowed by a gate.
    const presses = Array.from({ length: 6 }, (_, i) => tap(100, 7 + i * 250));
    const r = play(presses, 454, 40);
    expect({ sends: r.sends, steps: r.steps, snaps: r.snaps }).toEqual({ sends: 6, steps: 6, snaps: 0 });
    expect(r.taps.map((t) => `${t.sends}/${t.steps}`)).toEqual(Array(6).fill('1/1'));
  });

  it('a tap during an unconfirmed step is not swallowed by the send spacing', () => {
    // Slow link: the first step is still unconfirmed when the second
    // 60 ms tap comes and goes. Both taps walk.
    const r = play([tap(60, 7), tap(60, 110)], 454, 80);
    expect({ sends: r.sends, steps: r.steps }).toEqual({ sends: 2, steps: 2 });
    expect(r.taps.map((t) => `${t.sends}/${t.steps}`)).toEqual(['1/1', '1/1']);
  });

  it('owed taps go out in the order they were tapped', () => {
    // East walks; north and west are tapped while it is still queued.
    const r = play([tap(60, 7), { dir: Direction.North, at: 110, hold: 60 }, { dir: Direction.West, at: 230, hold: 60 }], 454, 80);
    expect(r.dirs).toEqual([Direction.East, Direction.North, Direction.West]);
    expect(r.steps).toBe(3);
  });

  it('a direction rolled through while held is not owed a step', () => {
    // East walks and its lookahead is queued; the stick passes through
    // south on its way to west — only west is owed.
    const r = play([
      { dir: Direction.East, at: 7, hold: 400 },
      { dir: Direction.South, at: 407, hold: 30 },
      { dir: Direction.West, at: 437, hold: 60 },
    ], 454, 40);
    expect(r.dirs).not.toContain(Direction.South);
    expect(r.sends).toBe(r.steps);
  });

  it.each([250, 454, 681])('a held walk at a %i ms step never sends a move the server drops', (stepMs) => {
    const r = play([{ dir: Direction.East, at: 7, hold: 3000 }], stepMs, 30);
    expect(r.sends).toBe(r.steps);
    expect(r.steps).toBeGreaterThanOrEqual(Math.floor(3000 / stepMs));
    expect(r.snaps).toBe(0); // no predicted tile the server never walks
  });

  it('records a hold that turns into another direction with its real duration', () => {
    const r = play([{ dir: Direction.East, at: 7, hold: 1200 }, { dir: Direction.North, at: 1207, hold: 900 }], 454, 30);
    expect(r.taps.map((t) => t.holdMs)).toEqual([expect.any(Number), expect.any(Number)]);
    expect(r.taps[0].holdMs as number).toBeGreaterThanOrEqual(1175);
    expect(r.sends).toBe(r.steps);
    expect(r.flush + r.snaps).toBe(0);
  });
});
