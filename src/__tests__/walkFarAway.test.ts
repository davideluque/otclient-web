import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockWalker, type MockDirection } from '../../proxy/mockWalkPacing';
import { createWalkController } from '../lib/jamera/walkController';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { WalkDirection } from '../lib/net/common/types';
import type { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import { RENDER_DELAY_MS } from '../lib/render/motion/playout';
import {
  beginRoute, beginStep, cancelPrewalk, confirmSelfMoves, createPrewalk, prewalkContinuation, prewalkStateAt, reconcileSelfMoves, settlePrewalk, stepDestination,
} from '../lib/render/motion/prewalk';

// #973, #1192, #1223: the real walk controller and prediction against the pretend server, with a player
// far away. One row of the map is spare, so the picture may be one tile ahead of the server at most.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NAMES: MockDirection[] = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'];
const FRAME_MS = 8;
/** Two steps before, so that the way there and back is known. */
const WARM_UP_MS = 3000;

interface Far { /** The first step after this time leads to another floor, where the server waits twice as long. `seen`: the page knows the stairs. */ stairs?: number; seen?: boolean; /** The way there stands still. */ stall?: { from: number; to: number }; /** The way back stands still. */ silence?: { from: number; to: number }; /** The character itself is slower for a while: so long takes a tile then. */ slowed?: { from: number; to: number; step: number }; /** Changes: from this time on, the other way there and back. */ then?: { at: number; roundTrip: number }; /** The player's setting; on if left out. */ fullPace?: boolean; roundTrip: number; step: number; jitter?: number; seed?: number }
interface Held { dir: WalkDirection; from: number; to: number }

function random(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; };
}

function play({ roundTrip, step: usual, jitter = 0, seed = 1, then, slowed, stairs, stall, silence, seen = true, fullPace = true }: Far, held: Held[], ms: number, route?: WalkDirection[]) {
  const protocol = new GameProtocol(), pw = createPrewalk(), rand = random(seed), server = { x: 100, y: 100 };
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
  const t0 = performance.now(), now = () => performance.now() - t0;
  const line = (stands?: { from: number; to: number }) => {
    let last = 0;
    return (run: () => void) => {
      const from = stands && now() >= WARM_UP_MS + stands.from && now() < WARM_UP_MS + stands.to ? WARM_UP_MS + stands.to + t0 : 0;
      last = Math.max(last, from, performance.now() + (then && performance.now() - t0 > WARM_UP_MS + then.at ? then.roundTrip : roundTrip) / 2 + rand() * jitter); // The order stays.
      setTimeout(run, last - performance.now());
    };
  };
  let sends = 0, step = usual, serverStep = usual;
  if (slowed) for (const [at, ms] of [[slowed.from, slowed.step], [slowed.to, usual]]) setTimeout(() => { serverStep = ms; back(() => { step = ms; }); }, WARM_UP_MS + at);
  // Something moves nearby all the time.
  const nearby = setInterval(() => back(() => { client.heardAt = performance.now(); }), 100);
  let floor = 7, climbed = false;
  const there = line(stall), back = line(silence), path: string[] = [], steps: number[] = [];
  const mock = createMockWalker((name) => {
    const from = { ...server, z: floor }, to = stepDestination(from, NAMES.indexOf(name) as WalkDirection);
    if (stairs !== undefined && !climbed && now() >= WARM_UP_MS + stairs) { climbed = true; floor = 6; }
    const z = floor;
    Object.assign(server, { x: to.x, y: to.y });
    path.push(name); steps.push(now());
    back(() => {
      Object.assign(world, { playerX: to.x, playerY: to.y, playerZ: z, selfSteps: world.selfSteps + 1 });
      confirmSelfMoves(pw, 1, { ...to, z }, performance.now(), { from, stepMs: step * (to.x !== from.x && to.y !== from.y ? 2 : 1) });
    });
  }, () => serverStep, { floorChange: () => stairs !== undefined && floor === 6 && steps.filter(s => s >= WARM_UP_MS + stairs).length === 1 });
  const all = [{ dir: Direction.West as WalkDirection, from: 0, to: 40 }, { dir: Direction.East as WalkDirection, from: 1000, to: 1040 }, ...held.map(h => ({ ...h, from: h.from + WARM_UP_MS, to: h.to + WARM_UP_MS }))];
  const at = () => ({ x: world.playerX, y: world.playerY, z: world.playerZ });
  const walker = createWalkController({
    client, world, stepMs: () => step, fullPace: () => fullPace,
    getHeldDirection: () => all.find(h => now() >= h.from && now() < h.to)?.dir ?? null,
    // Near the stairs in time stands for the tile that leads up.
    carefulAt: () => seen && stairs !== undefined && world.playerZ === 7 && now() > WARM_UP_MS + stairs - roundTrip / 2 - 2 * usual,
    onLost: () => cancelPrewalk(pw, performance.now()),
    onStepSent: (dir, sentAt) => {
      sends++;
      beginStep(pw, prewalkContinuation(pw, sentAt) ?? at(), dir, sentAt, step * (dir >= 4 ? 2 : 1));
      there(() => mock.request(NAMES[dir]));
    },
  });
  if (route) setTimeout(() => {
    beginRoute(pw, at(), route, performance.now(), () => step);
    there(() => mock.walkRoute(route.map(d => NAMES[d])));
  }, WARM_UP_MS);
  const frames: { t: number; x: number; y: number; ahead: number; /** Walking east. */ behind: number }[] = [];
  const frame = setInterval(() => {
    reconcileSelfMoves(pw, at(), at(), 0, performance.now(), (_to, diagonal) => step * (diagonal ? 2 : 1));
    settlePrewalk(pw, performance.now(), RENDER_DELAY_MS);
    const p = prewalkStateAt(pw, performance.now()) ?? at();
    if (now() >= WARM_UP_MS) frames.push({ t: now() - WARM_UP_MS, x: p.x, y: p.y, ahead: Math.max(Math.abs(p.x - world.playerX), Math.abs(p.y - world.playerY)), behind: world.playerX - p.x });
  }, FRAME_MS);
  vi.advanceTimersByTime(WARM_UP_MS + ms);
  walker.destroy(); mock.destroy(); clearInterval(frame); clearInterval(nearby);
  const moves = frames.slice(1).map((f, i) => ({ t: f.t, d: Math.hypot(f.x - frames[i].x, f.y - frames[i].y) }));
  const moving = moves.filter(m => m.d > 1e-6), first = moving[0]?.t ?? Infinity, last = moving.at(-1)?.t ?? 0;
  let still = 0, run = 0;
  for (const m of moves) if (m.t > first && m.t < last) { run = m.d > 1e-6 ? 0 : run + FRAME_MS; still = Math.max(still, run); }
  const walked = steps.slice(2).map(s => s - WARM_UP_MS), gaps = walked.slice(2).map((s, i) => s - walked[i + 1]);
  return {
    /** The longest way that the picture goes against a walk to the east. */
    back: Math.max(0, ...frames.slice(1).map((f, i) => frames[i].x - f.x)),
    lost: sends - path.length, walked, path: path.slice(2), first, still, server, end: frames.at(-1)!, frames,
    ahead: Math.max(...frames.map(f => f.ahead)),
    fastest: Math.max(...moves.map(m => m.d)) / FRAME_MS * usual,
    perTile: gaps.reduce((a, b) => a + b, 0) / gaps.length,
  };
}

const LINES = [30, 100, 150, 250, 400].flatMap(roundTrip => [150, 200, 300, 500].map(step => ({ roundTrip, step })));

describe('walking with a slow line', () => {
  it.each(LINES)('$roundTrip ms there and back, $step ms a tile: no black edge, no standing still, no jump', far => {
    const r = play(far, [{ dir: Direction.East, from: 0, to: 3000 }], 6000);
    expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
    expect(r.first).toBeLessThanOrEqual(50);
    expect(r.still).toBeLessThanOrEqual(2 * FRAME_MS);
    expect(r.fastest).toBeLessThanOrEqual(1.2);
    expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
  });

  it.each([30, 100, 250].flatMap(roundTrip => [150, 300].flatMap(step => [2, 3].map(times => ({ roundTrip, step, times })))))('$roundTrip ms there and back, $step ms a tile: a character $times times slower for a second is not taken for a slow line', ({ roundTrip, step, times }) => {
    for (let from = 700; from < 1000; from += 50) {
      for (const fullPace of [true, false]) {
        const r = play({ roundTrip, step, fullPace, slowed: { from, to: from + 1000, step: step * times } }, [{ dir: Direction.East, from: 0, to: 6000 }], 9000);
        // Behind for a moment where the character gets fast again within the way there and back; more with steps sent ahead.
        expect(r.frames.filter(f => f.behind > 1.35).length * FRAME_MS).toBeLessThanOrEqual(fullPace ? 400 : 0);
        expect(r.ahead).toBeLessThanOrEqual(2);
        expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
      }
    }
  });

  it.each(LINES.filter(l => l.roundTrip <= 2 * l.step - 50))('$roundTrip ms there and back, $step ms a tile: walks as fast as the server allows', far => {
    expect(play(far, [{ dir: Direction.East, from: 0, to: 4000 }], 7000).perTile).toBeLessThanOrEqual(far.step * 1.03);
  });

  it.each(LINES.filter(l => l.roundTrip > l.step))('$roundTrip ms there and back, $step ms a tile, switched off: a step waits for the answer, and the character stops as soon as before', far => {
    const letGo = 2400, r = play({ ...far, fullPace: false }, [{ dir: Direction.East, from: 0, to: letGo }], 6000);
    expect(r.perTile).toBeGreaterThan(far.roundTrip - 5);
    // Not one step is begun later than a step after the last answer that came in time.
    expect(r.walked.filter(t => t > letGo + far.roundTrip / 2 + 1)).toEqual([]);
    expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
  });

  /** The average over the last seconds of a long walk: a move that got lost must not slow down what follows. */
  const later = (r: ReturnType<typeof play>, from: number, to: number) => { const w = r.walked.filter(t => t > from && t < to); return (w.at(-1)! - w[0]) / (w.length - 1); };
  const DISTURBED = [30, 100, 200, 300, 400].flatMap(roundTrip => [150, 200, 300].map(step => ({ roundTrip, step })));
  const normal = ({ roundTrip, step }: Far) => later(play({ roundTrip, step }, [{ dir: Direction.East, from: 0, to: 9000 }], 9000), 5000, 9000);

  it.each(DISTURBED)('$roundTrip ms there and back, $step ms a tile: full pace again after stairs, known or not, straight on or round a corner', far => {
    for (const seen of [true, false]) for (const turns of [false, true]) for (let at = 0; at < 300; at += 25) {
      const held = turns ? [{ dir: Direction.East, from: 0, to: 1500 + at }, { dir: Direction.South, from: 1500 + at, to: 9000 }] : [{ dir: Direction.East, from: 0, to: 9000 }];
      const r = play({ ...far, stairs: turns ? 1500 : 1500 + at, seen }, held, 11000);
      expect(later(r, 5000, 9000)).toBeLessThanOrEqual(normal(far) * 1.05);
      if (seen) expect(r.lost).toBe(0);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each(DISTURBED)('$roundTrip ms there and back, $step ms a tile: full pace again after a stall on the way there, and after the character was slowed', far => {
    for (let from = 1500; from < 1800; from += 25) for (const what of [{ stall: { from, to: from + 250 } }, { stall: { from, to: from + 500 } }, { slowed: { from, to: from + 1000, step: far.step * 2 } }]) {
      const r = play({ ...far, ...what }, [{ dir: Direction.East, from: 0, to: 9000 }], 11000);
      expect(later(r, 6000, 9000)).toBeLessThanOrEqual(normal(far) * 1.05);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each([100, 200, 300].flatMap(roundTrip => [200, 300].map(step => ({ roundTrip, step }))))('$roundTrip ms there and back, $step ms a tile: waits while no answers come at all, and does not walk on blindly', far => {
    for (const long of [250, 400, 600]) for (let from = 1500; from < 1700; from += 25) {
      const r = play({ ...far, silence: { from, to: from + long } }, [{ dir: Direction.East, from: 0, to: 6000 }], 9000);
      expect(r.lost).toBe(0);
      expect(r.fastest).toBeLessThan(5); // Catches up, but does not jump: that would be a whole tile in a frame.
      expect(r.walked.filter(t => t > from && t < from + long).length).toBeLessThanOrEqual(3);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each(DISTURBED)('$roundTrip ms there and back, $step ms a tile: full pace after a clicked way that a key takes over', far => {
    for (let from = 800; from < 1100; from += 25) {
      const r = play(far, [{ dir: Direction.South, from, to: 9000 }], 11000, Array<WalkDirection>(14).fill(Direction.East));
      expect(later(r, 5000, 9000)).toBeLessThanOrEqual(normal(far) * 1.05);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each(LINES)('$roundTrip ms there and back, $step ms a tile: a tap is one tile', far => {
    for (const hold of [30, 60, 90, 120]) expect(play(far, [{ dir: Direction.East, from: 0, to: hold }], 3000).path).toEqual(['east']);
  });

  it.each(LINES)('$roundTrip ms there and back, $step ms a tile: a corner is walked once, and the picture ends with the server', far => {
    for (let turn = 700; turn < 1100; turn += 50) {
      const r = play(far, [{ dir: Direction.East, from: 0, to: turn }, { dir: Direction.South, from: turn, to: turn + 900 }], 5000);
      expect(r.path.join(' ')).toMatch(/^(east ?)+(south ?)+$/);
      expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each([{ roundTrip: 150, step: 150 }, { roundTrip: 250, step: 200 }, { roundTrip: 250, step: 150 }])('$roundTrip ms with up to 30 ms more each way, $step ms a tile: never a black edge, hardly a halt', far => {
    for (let seed = 1; seed < 12; seed++) {
      const r = play({ ...far, jitter: 30, seed }, [{ dir: Direction.East, from: 0, to: 3000 }], 6000);
      expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
      expect(r.still).toBeLessThanOrEqual(50);
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it('a line that gets slower while walking: the picture has learned it after a few tiles', () => {
    const r = play({ roundTrip: 60, step: 200, then: { at: 1000, roundTrip: 300 } }, [{ dir: Direction.East, from: 0, to: 6000 }], 8000);
    expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
    expect(r.perTile).toBeLessThan(220); // And walks at the server's pace again.
    const late = r.frames.filter(f => f.t > 2800 && f.t < 6000);
    expect(late.slice(1).filter((f, i) => f.x - late[i].x < 1e-6)).toEqual([]);
  });

  it.each([250, 400])('walks at full pace again soon after the line has changed from 30 to %i ms between two walks', (roundTrip) => {
    const r = play({ roundTrip: 30, step: 150, then: { at: -500, roundTrip } }, [{ dir: Direction.East, from: 0, to: 2400 }, { dir: Direction.West, from: 3500, to: 5900 }], 8000);
    const back = r.walked.filter(t => t > 3500);
    expect((back.at(-1)! - back[1]) / (back.length - 2)).toBeLessThan(160);
  });

  it('a line that gets faster while walking loses no step', () => {
    for (let at = 800; at < 1400; at += 50) {
      const r = play({ roundTrip: 400, step: 200, then: { at, roundTrip: 60 } }, [{ dir: Direction.East, from: 0, to: 4000 }], 7000);
      expect(r.perTile).toBeLessThan(215);
      expect(r.back).toBeLessThan(0.1); // The steps on their way arrive together, and one can replace another.
      expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
    }
  });

  it.each(LINES)('$roundTrip ms there and back, $step ms a tile: a clicked way shows no black edge either', far => {
    const r = play(far, [], 9000, Array<WalkDirection>(9).fill(Direction.East));
    expect(r.ahead).toBeLessThanOrEqual(1 + 1e-6);
    expect(r.still).toBeLessThanOrEqual(FRAME_MS);
    expect({ x: r.end.x, y: r.end.y }).toEqual(r.server);
  });
});

describe('a step sent before the last one is answered', () => {
  type More = Partial<Parameters<typeof createWalkController>[0]>;
  const setup = (carefulAt?: () => boolean, fullPace = true, { way = 250, ...more }: More & { way?: number } = {}) => {
    const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld, protocol = new GameProtocol();
    const client = { getState: () => 'in_game', getProtocol: () => protocol, send: () => {} } as unknown as GameClient;
    const sent: number[] = [];
    let dir: WalkDirection | null = Direction.East;
    const walker = createWalkController({ client, world, getHeldDirection: () => dir, stepMs: () => 200, carefulAt, fullPace: () => fullPace, onStepSent: () => sent.push(performance.now()), ...more });
    const answer = () => { world.playerX++; world.selfSteps++; };
    // Two steps from rest tell the way there and back.
    for (let i = 0; i < 2; i++) { dir = Direction.East; vi.advanceTimersByTime(25); dir = null; vi.advanceTimersByTime(way); answer(); vi.advanceTimersByTime(1000); }
    sent.length = 0;
    return { sent, answer, world, client, hold: (to: WalkDirection = Direction.East) => { dir = to; }, done: () => walker.destroy() };
  };

  it('goes out once the server has begun the one before it, and never more than three are unanswered', () => {
    const s = setup();
    s.hold(); vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(224); // The first answer comes at 250.
    expect(s.sent).toHaveLength(2);
    vi.advanceTimersByTime(26); s.answer(); vi.advanceTimersByTime(150);
    expect(s.sent).toHaveLength(3);
    s.done();
  });

  it('does not go out while an answer is overdue: the line stands still, and steps would replace each other', () => {
    const s = setup();
    s.hold(); vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(700);
    expect(s.sent).toHaveLength(2);
    s.done();
  });

  it('waits for the answer when the player has switched it off, also in the middle of a walk', () => {
    const s = setup(undefined, false);
    s.hold(); vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(250); s.answer(); vi.advanceTimersByTime(150);
    expect(s.sent).toHaveLength(2);
    s.done();
  });

  it('waits for the answer before a tile to be careful at', () => {
    const s = setup(() => true);
    s.hold(); vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(250); s.answer(); vi.advanceTimersByTime(150);
    expect(s.sent).toHaveLength(2);
    s.done();
  });

  /** How many steps are out once the second one could have been followed by a third. */
  const out = (s: ReturnType<typeof setup>, meanwhile = () => {}) => {
    s.hold(); vi.advanceTimersByTime(275); s.answer(); meanwhile(); vi.advanceTimersByTime(150); s.done();
    return s.sent.length;
  };

  it('stays the exception: not into something solid, not after stairs or a push, not once the character is slowed', () => {
    expect(out(setup())).toBe(3);
    expect(out(setup(undefined, true, { solidAhead: () => true }))).toBeLessThan(3);
    const stairs = setup(); expect(out(stairs, () => { stairs.world.playerZ--; })).toBe(2);
    const push = setup(); expect(out(push, () => { push.world.playerX += 3; })).toBe(2);
    let tile = 200; expect(out(setup(undefined, true, { stepMs: () => tile }), () => { tile = 400; })).toBe(2);
  });

  it('a diagonal step still waits for the answer', () => {
    const s = setup();
    s.hold(); vi.advanceTimersByTime(275); s.answer(); s.hold(5); vi.advanceTimersByTime(150);
    expect(s.sent).toHaveLength(2);
    s.done();
  });

  it('a missing answer is given up soon, and the picture is told', () => {
    const onLost = vi.fn(), s = setup(undefined, true, { onLost });
    s.hold(); vi.advanceTimersByTime(275); s.answer(); vi.advanceTimersByTime(150);
    expect(s.sent).toHaveLength(3);
    vi.advanceTimersByTime(300);
    expect(onLost).not.toHaveBeenCalled(); // Nothing at all was heard: the line stands still.
    s.client.heardAt = performance.now(); vi.advanceTimersByTime(300);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(s.sent.length).toBeGreaterThan(3);
    s.done();
  });

  it.each([30, 60])('%i ms there and back: the same steps at the same times, switched on or off', (roundTrip) => {
    for (const step of [150, 200, 300, 500]) for (const jitter of roundTrip < 60 ? [0, 30] : [0]) for (let turn = 700; turn < 1000; turn += 50) {
      const [on, off] = [true, false].map(fullPace => play({ roundTrip, step, jitter, fullPace }, [{ dir: Direction.East, from: 0, to: turn }, { dir: Direction.South, from: turn, to: turn + 1500 }], 5000));
      expect(on.walked).toEqual(off.walked);
    }
  });
});
