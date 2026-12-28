import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker, type MockDirection } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import {
  beginStep, confirmSelfMoves, createPrewalk, prewalkContinuation, prewalkStateAt, setConfirmStepObserver,
  settlePrewalk, stepDestination,
} from '../lib/render/motion/prewalk';
import { RENDER_DELAY_MS } from '../lib/render/motion/playout';
import type { WalkDirection } from '../lib/net/common/types';

// #450: the real walk controller and pre-walk chain against the Jamera
// pacing mock, wired the way main.ts and the renderer wire them, with the
// step duration charged for the tile ENTERED on both sides. The camera is
// the predicted position, or the confirmed tile when nothing is predicted.

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); setConfirmStepObserver(null); });

const NAMES: MockDirection[] = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'];
const FRAME_MS = 8;

interface Segment { dir: WalkDirection | null; until: number }

function walk(segments: Segment[], ground: (x: number, y: number) => number, oneWay: number) {
  const protocol = new GameProtocol();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
  const server = { x: 100, y: 100 };
  const pw = createPrewalk();
  const results: string[] = [];
  setConfirmStepObserver((r) => results.push(r));
  const mock = createMockWalker((name) => {
    const d = stepDestination({ ...server, z: 7 }, NAMES.indexOf(name) as WalkDirection);
    server.x = d.x; server.y = d.y;
    setTimeout(() => {
      world.playerX = d.x; world.playerY = d.y; world.selfSteps++;
      confirmSelfMoves(pw, 1, { x: d.x, y: d.y, z: 7 }, performance.now());
    }, oneWay);
  }, () => ground(server.x, server.y));
  const t0 = performance.now();
  const walker = createWalkController({
    client, world,
    getHeldDirection: () => segments.find((s) => performance.now() - t0 < s.until)?.dir ?? null,
    stepMs: (tile) => ground(tile.x, tile.y),
    onStepSent: (dir, now) => {
      const from = prewalkContinuation(pw, now) ?? { x: world.playerX, y: world.playerY, z: 7 };
      const to = stepDestination(from, dir);
      beginStep(pw, { x: world.playerX, y: world.playerY, z: 7 }, dir, now, ground(to.x, to.y) * (dir >= 4 ? 2 : 1));
      setTimeout(() => mock.request(NAMES[dir]), oneWay);
    },
  });
  const camera: Array<{ x: number; y: number }> = [];
  const frame = setInterval(() => {
    const now = performance.now();
    settlePrewalk(pw, now, RENDER_DELAY_MS);
    camera.push(prewalkStateAt(pw, now) ?? { x: world.playerX, y: world.playerY });
  }, FRAME_MS);
  vi.advanceTimersByTime(segments.at(-1)!.until + 3000);
  walker.destroy(); mock.destroy(); clearInterval(frame);
  const moves = camera.slice(1).map((c, i) => Math.hypot(c.x - camera[i].x, c.y - camera[i].y));
  return {
    results, steps: world.selfSteps, maxMove: Math.max(...moves),
    final: camera.at(-1)!, server,
  };
}

const flat = (ms: number) => () => ms;

describe('pre-walk glides at the server pace (#450)', () => {
  it.each([10, 40, 80])('a held walk moves at one tile per step duration every frame, %i ms one way', (oneWay) => {
    const r = walk([{ dir: Direction.East, until: 3000 }], flat(454), oneWay);
    expect(r.steps).toBeGreaterThanOrEqual(6);
    expect(r.results.every((x) => x === 'match')).toBe(true);
    // Never faster than the server walks: no catch-up dash, no snap.
    expect(r.maxMove).toBeLessThanOrEqual(FRAME_MS / 454 + 1e-9);
  });

  it('across road and grass each glide takes the entered tile\'s time', () => {
    const ground = (x: number): number => (x % 2 ? 681 : 454);
    const r = walk([{ dir: Direction.East, until: 4000 }], ground, 30);
    expect(r.results.every((x) => x === 'match')).toBe(true);
    expect(r.maxMove).toBeLessThanOrEqual(FRAME_MS / 454 + 1e-9);
    expect(r.final).toEqual({ x: r.server.x, y: r.server.y });
  });
});

describe('a direction change mid-step never snaps the camera (#450)', () => {
  // Turn north at every phase of the east step, on fast and slow links.
  const phases = Array.from({ length: 16 }, (_, i) => 300 + i * 41);
  it.each([10, 40, 80])('east then north at any phase, %i ms one way', (oneWay) => {
    for (const turnAt of phases) {
      const r = walk([
        { dir: Direction.East, until: turnAt },
        { dir: Direction.North, until: turnAt + 1200 },
      ], flat(454), oneWay);
      const summary = { turnAt, oneWay, flush: r.results.filter((x) => x !== 'match').length };
      expect(summary).toEqual({ turnAt, oneWay, flush: 0 });
      expect(r.maxMove).toBeLessThanOrEqual(FRAME_MS / 454 + 1e-9);
      expect(r.final).toEqual({ x: r.server.x, y: r.server.y });
    }
  });

  it.each([380, 600, 820])('steering a held walk diagonally at %i ms glides without a jump', (turnAt) => {
    const r = walk([
      { dir: Direction.East, until: turnAt },
      { dir: 4 as WalkDirection, until: turnAt + 2000 },
    ], flat(454), 30);
    expect(r.results.every((x) => x === 'match')).toBe(true);
    // A diagonal crosses √2 tiles over twice the step.
    expect(r.maxMove).toBeLessThanOrEqual(FRAME_MS / 454 + 1e-9);
    expect(r.final).toEqual({ x: r.server.x, y: r.server.y });
  });

  it('a reversal mid-step finishes the step, then walks back without a jump', () => {
    const r = walk([
      { dir: Direction.East, until: 700 },
      { dir: Direction.West, until: 1900 },
    ], flat(454), 40);
    expect(r.results.every((x) => x === 'match')).toBe(true);
    expect(r.maxMove).toBeLessThanOrEqual(FRAME_MS / 454 + 1e-9);
    expect(r.final).toEqual({ x: r.server.x, y: r.server.y });
  });
});
