import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanaryWalker, type MockDirection } from '../../proxy/mockWalkPacing';
import type { GameWorld } from '../lib/GameWorld';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { WalkDirection } from '../lib/net/common/types';
import { RENDER_DELAY_MS } from '../lib/render/motion/playout';
import { beginStep, cancelPrewalk, createPrewalk, prewalkStateAt, reconcileSelfMoves, settlePrewalk, stepDestination } from '../lib/render/motion/prewalk';

// The real walk controller and the drawn position against Canary's pacing, with the way to the server simulated.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NAMES: MockDirection[] = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'];
const [EAST, SOUTH, SOUTHEAST] = [1, 2, 5] as WalkDirection[];
const STEP_MS = 200, FRAME_MS = 1000 / 60;
const stepMs = (diagonal: boolean) => STEP_MS * (diagonal ? 3 : 1);

interface Options { blocked?: (x: number) => boolean; waitAfterRefusal?: boolean }

/** Holds one direction after the other, each until its time. */
function walk(held: Array<{ dir: WalkDirection; until: number }>, roundTrip: number, { blocked, waitAfterRefusal }: Options = {}) {
  const start = performance.now(), time = () => Math.round(performance.now() - start);
  const later = (arrive: () => void) => { setTimeout(arrive, roundTrip / 2); };
  const protocol = new GameProtocol(), pw = createPrewalk();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
  const position = () => ({ x: world.playerX, y: world.playerY, z: 7 });
  let at = position();
  const steps: Array<{ dir: MockDirection; at: number }> = [];
  const next = (dir: MockDirection) => stepDestination(at, NAMES.indexOf(dir) as WalkDirection);
  const server = createCanaryWalker(dir => {
    const to = at = next(dir);
    steps.push({ dir, at: time() });
    later(() => { world.playerX = to.x; world.playerY = to.y; world.selfSteps++; });
  }, () => STEP_MS, {
    waitAfterRefusal, blocked: dir => blocked?.(next(dir).x) ?? false,
    onCancel: () => later(() => { walker.cancel(EAST); cancelPrewalk(pw); }),
  });
  const walker = createWalkController({
    client, world, stepMs: () => STEP_MS, diagonalCost: () => 3,
    getHeldDirection: () => held.find(({ until }) => time() < until)?.dir ?? null,
    onStepSent: (dir, now) => { beginStep(pw, position(), dir, now, stepMs(dir >= 4)); later(() => server.request(NAMES[dir])); },
  });
  let seen = position(), seenSteps = 0, longestStop = 0, stop = 0, drawn: { x: number; y: number } = seen;
  const frame = setInterval(() => {
    const now = performance.now();
    reconcileSelfMoves(pw, seen, position(), world.selfSteps - seenSteps, now, (_, diagonal) => stepMs(diagonal));
    seen = position(); seenSteps = world.selfSteps;
    settlePrewalk(pw, now, RENDER_DELAY_MS);
    const { x, y } = prewalkStateAt(pw, now) ?? seen;
    stop = x === drawn.x && y === drawn.y ? stop + FRAME_MS : 0;
    longestStop = Math.max(longestStop, stop);
    drawn = { x, y };
  }, FRAME_MS);
  vi.advanceTimersByTime(held[held.length - 1].until);
  walker.destroy(); server.destroy(); clearInterval(frame);
  return { steps, gaps: steps.slice(1).map((step, i) => step.at - steps[i].at), longestStop };
}

describe.each([2, 20, 100, 200])('walking on Canary with a round trip of %i ms', (roundTrip) => {
  it('a held diagonal takes three steps\' time for each tile and is drawn without a stop', () => {
    const { gaps, longestStop } = walk([{ dir: SOUTHEAST, until: 6000 }], roundTrip);
    expect(new Set(gaps)).toEqual(new Set([600]));
    expect(longestStop).toBeLessThan(roundTrip + 60); // Only before the first step.
  });

  // A monster stands to the east. The next step the way that is free must not get lost (#942).
  const fight = [{ dir: SOUTHEAST, until: 400 }, { dir: EAST, until: 1000 }, { dir: SOUTH, until: 3500 }];
  const monster = (x: number) => x >= 102;

  it('walks on after a refused step without a long stop', () => {
    const { steps, gaps, longestStop } = walk(fight, roundTrip, { blocked: monster });
    expect(steps[1].dir).toBe('south');
    expect(Math.max(...gaps.slice(1))).toBe(STEP_MS);
    expect(longestStop).toBeLessThan(450);
  });

  it('walks on at once where the server does not wait after a refusal', () => {
    const { steps, gaps } = walk(fight, roundTrip, { blocked: monster, waitAfterRefusal: false });
    expect(steps[1].dir).toBe('south');
    expect(steps[1].at).toBeLessThan(1000 + roundTrip + 60); // The answer to the step before comes first.
    expect(Math.max(...gaps.slice(1))).toBe(STEP_MS);
  });
});
