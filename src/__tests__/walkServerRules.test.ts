import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker, type MockDirection } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import type { WalkDirection } from '../lib/net/common/types';
import {
  beginStep, cancelPrewalk, confirmStep, createPrewalk, prewalkContinuation, prewalkStateAt, reconcileSelfMoves,
  stepDestination, type PrewalkState,
} from '../lib/render/motion/prewalk';

// Replays from the Codex reviews of #688 that concern the prediction, run
// against the real walk controller, pre-walk chain and the Jamera pacing
// mock. The mock also sends 0xB5 for a failed route step and when a manual
// move or a stop aborts a route, and silently replaces a queued move, as
// the 7.6 server does. Replays that need the controller's lookahead rework
// live with that follow-up.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NAMES: MockDirection[] = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'];
type Pos = { x: number; y: number };

interface Options {
  oneWay: number;
  /** Step duration of the tile entered, at time t (ms since start). */
  ground?: (tile: Pos, t: number) => number;
  blocked?: (tile: Pos) => boolean;
  /** The player's facing at the start; 0xB5 carries the current facing. */
  facing?: WalkDirection;
}

function server(o: Options) {
  const t0 = performance.now();
  const t = (): number => performance.now() - t0;
  const ground = (tile: Pos): number => o.ground?.(tile, t()) ?? 454;
  const protocol = new GameProtocol();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
  const pos = { x: 100, y: 100 };
  // Protocol76::sendCancelWalk sends the facing; a blocked move does not
  // turn the player, a diagonal faces its east/west part.
  let facing: WalkDirection = o.facing ?? Direction.South;
  const pw: PrewalkState = createPrewalk();
  let seen = { x: 100, y: 100, z: 7 };
  let seenSteps = 0;
  const reconcile = (): void => {
    const now = { x: world.playerX, y: world.playerY, z: 7 };
    reconcileSelfMoves(pw, seen, now, world.selfSteps - seenSteps, performance.now(), (to, d) => ground(to) * (d ? 2 : 1));
    seen = now; seenSteps = world.selfSteps;
  };
  const execs: Array<{ dir: MockDirection; at: number }> = [];
  const sends: Array<{ dir: WalkDirection; at: number }> = [];
  const segments: Array<{ dir: WalkDirection; from: number; to: number }> = [];
  const later = (fn: () => void): void => { setTimeout(fn, o.oneWay); };
  const mock = createMockWalker((dir) => {
    const d = stepDestination({ ...pos, z: 7 }, NAMES.indexOf(dir) as WalkDirection);
    pos.x = d.x; pos.y = d.y;
    const i = NAMES.indexOf(dir);
    facing = (i < 4 ? i : i === 4 || i === 5 ? Direction.East : Direction.West) as WalkDirection;
    execs.push({ dir, at: t() });
    later(() => { world.playerX = d.x; world.playerY = d.y; world.selfSteps++; reconcile(); });
  }, () => ground(pos), {
    blocked: (dir) => !!o.blocked?.(stepDestination({ ...pos, z: 7 }, NAMES.indexOf(dir) as WalkDirection)),
    onCancel: () => {
      const wire = facing;
      // The reworked controller ignores the facing (0xB5 names no move).
      later(() => { (walker.cancel as (facing?: WalkDirection) => void)(wire); cancelPrewalk(pw); });
    },
  });
  const walker = createWalkController({
    client, world,
    getHeldDirection: () => segments.find((s) => t() >= s.from && t() < s.to)?.dir ?? null,
    stepMs: (tile) => ground(tile),
    onStepSent: (dir, now) => {
      sends.push({ dir, at: t() });
      const from = prewalkContinuation(pw) ?? { x: world.playerX, y: world.playerY, z: 7 };
      const to = stepDestination(from, dir);
      beginStep(pw, { x: world.playerX, y: world.playerY, z: 7 }, dir, now, ground(to) * (dir >= 4 ? 2 : 1));
      later(() => mock.request(NAMES[dir]));
    },
  });
  return {
    world, pw, execs, sends, mock, t,
    hold(dir: WalkDirection, from: number, to: number) { segments.push({ dir, from, to }); },
    /** Run `fn` on the server at time `at`. */
    at(at: number, fn: () => void) { setTimeout(fn, at - t()); },
    teleport(to: Pos) { pos.x = to.x; pos.y = to.y; mock.teleport(); later(() => { world.playerX = to.x; world.playerY = to.y; reconcile(); }); },
    runTo(ms: number) { vi.advanceTimersByTime(ms - t()); },
    camera(): number { return prewalkStateAt(pw, performance.now())?.x ?? world.playerX; },
    done() { walker.destroy(); mock.destroy(); },
    serverPos: pos,
  };
}

const dirs = (list: Array<{ dir: unknown }>) => list.map((e) => e.dir);

describe('first review', () => {
  it('a wall cancel landing after the next press does not walk that tap twice (40 ms RTT, 454 ms)', () => {
    const s = server({ oneWay: 20, blocked: (p) => p.x === 101 && p.y === 100 });
    s.hold(Direction.East, 0, 30); // sent at 25, rejected at 45
    s.hold(Direction.North, 30, 95); // sent at 50, walks at 70; released at 95
    s.runTo(2000);
    expect(dirs(s.execs)).toEqual(['north']);
    expect(dirs(s.sends)).toEqual([Direction.East, Direction.North]);
    s.done();
  });

  it('a slow effect ending mid-step keeps the camera with the server (3000 → 454 ms at 100 ms, 20 ms RTT)', () => {
    const s = server({ oneWay: 10, ground: (_tile, t) => (t < 100 ? 3000 : 454) });
    s.hold(Direction.East, 0, 1100);
    s.runTo(1000);
    expect(s.world.playerX).toBe(103);
    expect(Math.abs(s.camera() - s.world.playerX)).toBeLessThanOrEqual(1);
    s.done();
  });

  it('a teleport flushes the prediction', () => {
    const pw = createPrewalk();
    beginStep(pw, { x: 100, y: 100, z: 7 }, Direction.East, 0, 454);
    confirmStep(pw, { x: 101, y: 100, z: 7 }, 20);
    reconcileSelfMoves(pw, { x: 101, y: 100, z: 7 }, { x: 300, y: 300, z: 7 }, 0, 100, () => 454);
    expect(prewalkStateAt(pw, 300)).toBeNull();
  });
});

describe('second review: 0xB5 also comes from routes, and queued moves are replaced silently', () => {
  it('an unrelated route-failure cancel does not make a tap walk twice (333 ms, 120 ms RTT)', () => {
    const s = server({ oneWay: 60, ground: () => 333, facing: Direction.North, blocked: (p) => p.x === 99 });
    s.at(0, () => s.mock.walkRoute(['west'])); // the route step fails at 333: 0xB5 lands at 393
    s.hold(Direction.East, 260, 290); // sent at 275, walks at 335
    s.hold(Direction.North, 360, 640); // sent at 375, queued behind east
    s.runTo(3000);
    expect(dirs(s.execs)).toEqual(['east', 'north']);
    expect(s.sends.filter((e) => e.dir === Direction.North)).toHaveLength(1);
    s.done();
  });

  it('a manual press that aborts a route walks once (454 ms, 20 ms RTT)', () => {
    const s = server({ oneWay: 10 });
    s.hold(Direction.North, 0, 30); // north walks at 35
    s.at(100, () => s.mock.walkRoute(['north', 'north', 'north'])); // first route step at 489
    s.hold(Direction.East, 615, 920); // aborts the route (0xB5) and stays queued
    s.runTo(4000);
    expect(s.execs.filter((e) => e.dir === 'east')).toHaveLength(1);
    expect(s.sends.filter((e) => e.dir === Direction.East)).toHaveLength(1);
    s.done();
  });

  it('a surviving move is not timed by the rejected move\'s destination', () => {
    // East blocked; north-east (101,99) is fast road, north (100,99) slow.
    const ground = (p: Pos): number => (p.x === 101 && p.y === 99 ? 250 : p.x === 100 && p.y === 99 ? 375 : 454);
    const s = server({ oneWay: 20, ground, facing: Direction.North, blocked: (p) => p.x === 101 && p.y === 100 });
    s.hold(Direction.East, 0, 30);
    s.hold(Direction.North, 30, 295);
    s.runTo(2000);
    expect(dirs(s.execs)).toEqual(['north']);
    expect(s.sends.filter((e) => e.dir === Direction.North)).toHaveLength(1);
    s.done();
  });

  it('a route-abort cancel does not jump the camera back over a confirmed glide', () => {
    const s = server({ oneWay: 10 });
    s.hold(Direction.East, 0, 30); // walks at ~35, confirmed at ~45
    s.at(100, () => s.mock.walkRoute(['north', 'north']));
    s.hold(Direction.North, 190, 230); // aborts the route: 0xB5 lands ~10 ms later
    s.runTo(150);
    let prev = s.camera();
    for (let t = 151; t <= 400; t++) {
      s.runTo(t);
      const x = s.camera();
      expect(Math.abs(x - prev)).toBeLessThanOrEqual(1 / 100);
      prev = x;
    }
    s.done();
  });

  it('a speed change does not stretch the running glide past the next one (454 → 384 ms, 20 ms RTT)', () => {
    const pw = createPrewalk();
    beginStep(pw, { x: 100, y: 100, z: 7 }, Direction.East, 0, 454);
    confirmStep(pw, { x: 101, y: 100, z: 7 }, 20);
    beginStep(pw, { x: 100, y: 100, z: 7 }, Direction.East, 279, 384); // chained at 454
    confirmStep(pw, { x: 102, y: 100, z: 7 }, 404); // the server started it at 384
    let prev = prewalkStateAt(pw, 400)!.x;
    for (let t = 401; t <= 800; t++) {
      const x = prewalkStateAt(pw, t)!.x;
      expect(x - prev).toBeLessThanOrEqual(1 / 300);
      expect(x).toBeGreaterThanOrEqual(prev);
      prev = x;
    }
  });
});

describe('lookahead rework (#449): replays that need the controller changes', () => {
  it('holding into a wall while facing elsewhere stays quiet (25 ms cancel RTT)', () => {
    const s = server({ oneWay: 12, facing: Direction.North, blocked: (p) => p.x === 101 });
    s.hold(Direction.East, 0, 2000);
    s.runTo(300);
    expect(dirs(s.sends)).toEqual([Direction.East]);
    s.runTo(2000);
    // About one retry per step, never one per round trip.
    expect(s.sends.length).toBeLessThanOrEqual(6);
    expect(s.execs).toEqual([]);
    s.done();
  });

  it('a server-driven diagonal holds its tile twice as long: two taps during it both walk', () => {
    const s = server({ oneWay: 10 });
    s.at(0, () => s.mock.walkRoute(['northeast'])); // executes at 454, occupies 908 ms
    s.runTo(500);
    expect(dirs(s.execs)).toEqual(['northeast']);
    s.hold(Direction.East, 954, 1004);
    s.hold(Direction.South, 1104, 1154);
    s.runTo(3500);
    expect(dirs(s.execs)).toEqual(['northeast', 'east', 'south']);
    s.done();
  });

  it('after a teleport a silently replaced move does not stall walking until a timeout', () => {
    const s = server({ oneWay: 10, blocked: (p) => p.x === 301 && p.y === 299 });
    s.at(10, () => s.teleport({ x: 300, y: 300 }));
    s.hold(Direction.East, 40, 60);
    s.hold(Direction.North, 70, 500);
    s.hold(Direction.South, 500, 900);
    s.runTo(3000);
    const south = s.sends.find((e) => e.dir === Direction.South);
    expect(south?.at).toBeLessThan(1000);
    expect(s.execs.some((e) => e.dir === 'south')).toBe(true);
    s.done();
  });

  it('a route failure with nothing in flight quiets no direction', () => {
    const s = server({ oneWay: 10, blocked: (p) => p.x === 100 });
    s.hold(Direction.East, 0, 30); // walks to 101 at 35
    s.at(1046, () => s.mock.walkRoute(['west'])); // fails at 1500 (west of 101 is x = 100)
    s.hold(Direction.East, 1525, 1575);
    s.hold(Direction.North, 1575, 1700);
    s.runTo(3500);
    const tap = s.sends.filter((e) => e.at > 1500);
    expect(tap[0]).toEqual({ dir: Direction.East, at: expect.any(Number) });
    expect(tap[0].at).toBeLessThanOrEqual(1550);
    expect(dirs(s.execs)).toEqual(['east', 'east', 'north']);
    s.done();
  });
});
