import { describe, expect, it } from 'vitest';
import { GameProtocol as GameProtocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as GameProtocol86 } from '../lib/net/8.6/GameProtocol';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { creatureDrawnAt, type CreatureDisplay } from '../lib/render/creatures';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { MAX_WAITING_STEPS, appendForwardSample, expectedStepMs, forwardStateAt } from '../lib/render/motion/forward';
import { RENDER_DELAY_MS, STEP_GLIDE_DEFAULT_MS, forgetGoneCreatures, type PlaybackBuffer } from '../lib/render/motion/playout';

const FRAME_MS = 1000 / 60;

/** One 0x6D: arrival time, tile (relative to the first one), ground speed of that tile. */
type Move = [at: number, x: number, y: number, ground: number];

/**
 * A troll (wire speed 126) wandering, recorded from the 8.60 server on
 * loopback. The server holds it floor(1000 × ground / 126) ms on each tile.
 */
const TROLL_SPEED = 126;
const TROLL: Move[] = [
  [440, -1, 0, 120], [1442, 0, 0, 150], [2634, 0, -1, 150], [3823, 0, 0, 150], [5013, 0, 1, 150],
  [6209, 1, 1, 150], [7395, 1, 0, 150], [8589, 0, 0, 150], [9773, 0, 1, 150], [10964, 1, 1, 150],
  [12160, 2, 1, 150], [13346, 2, 2, 150], [14535, 2, 3, 110], [15409, 1, 3, 150], [16593, 1, 4, 150],
];

interface Step { at: number; x: number; y: number; z?: number; stepMs: number }
interface Frame { t: number; x: number; y: number; moving: boolean; facing?: number }

const trollSteps = (moves: Move[]): Step[] =>
  moves.map(([at, x, y, ground]) => ({ at, x, y, stepMs: expectedStepMs(TROLL_SPEED, ground, false) }));

/** The renderer's work per frame for one creature that starts on (0, 0). */
function draw(steps: Step[], until = steps[steps.length - 1].at + 6000): Frame[] {
  const p: PlaybackBuffer = { samples: [{ x: 0, y: 0, z: 7, at: -RENDER_DELAY_MS }], cadence: STEP_GLIDE_DEFAULT_MS };
  const queue = [...steps];
  const frames: Frame[] = [];
  for (let now = 0; now < until; now += FRAME_MS) {
    while (queue.length > 0 && queue[0].at <= now) {
      const { at, x, y, z = 7, stepMs } = queue.shift()!;
      appendForwardSample(p, { x, y, z, at }, stepMs);
    }
    frames.push({ t: now, ...forwardStateAt(p.samples, now - RENDER_DELAY_MS) });
  }
  return frames;
}

/** Fastest one-frame speed, in tiles per second. */
const topSpeed = (frames: Frame[]): number => Math.max(...frames.slice(1).map((f, i) =>
  Math.max(Math.abs(f.x - frames[i].x), Math.abs(f.y - frames[i].y)) * 1000 / FRAME_MS));

/** Tile centres in the order the drawn creature came within a frame's travel of them. */
function tilesVisited(frames: Frame[]): string[] {
  const tiles: string[] = [];
  for (const { x, y } of frames) {
    const tile = `${Math.round(x) || 0},${Math.round(y) || 0}`;
    if (Math.max(Math.abs(x - Math.round(x)), Math.abs(y - Math.round(y))) < 0.05 && tiles[tiles.length - 1] !== tile) tiles.push(tile);
  }
  return tiles;
}

/** Frames drawn between tiles on both axes at once: a diagonal glide. */
const diagonalFrames = (frames: Frame[]): Frame[] => frames.filter(({ x, y }) =>
  Math.abs(x - Math.round(x)) > 0.05 && Math.abs(y - Math.round(y)) > 0.05);

const path = (steps: Step[]): string[] => ['0,0', ...steps.map(({ x, y }) => `${x},${y}`)];

/** Everything the server sends during a stall arrives together when it ends. */
const stalled = (moves: Move[], from: number, ms: number): Move[] =>
  moves.map(([at, ...rest]) => [at >= from && at < from + ms ? from + ms : at, ...rest]);

/** 30-80 ms of delay that changes per packet; TCP keeps the order. */
function jittered(moves: Move[]): Move[] {
  let last = 0;
  return moves.map(([at, ...rest], i) => {
    last = Math.max(last, at + 30 + (i * 37) % 51);
    return [last, ...rest];
  });
}

const STEP_MS = expectedStepMs(TROLL_SPEED, 150, false);

describe('server step time', () => {
  it('predicts every pause between the recorded steps', () => {
    for (let i = 1; i < TROLL.length - 1; i++) {
      const held = TROLL[i + 1][0] - TROLL[i][0];
      expect(Math.abs(held - expectedStepMs(TROLL_SPEED, TROLL[i][3], false))).toBeLessThanOrEqual(10);
    }
  });

  it('charges 8.60 monsters and NPCs three steps for a diagonal, players two', () => {
    const { creature } = new GameProtocol86();
    expect(creature.diagonalStepCost(0x10000001)).toBe(2);
    expect(creature.diagonalStepCost(0x40000001)).toBe(3);
    expect(creature.diagonalStepCost(0x80000001)).toBe(3);
    expect(new GameProtocol76().creature.diagonalStepCost(0x40000001)).toBe(2);
    // A rat (wire speed 134) on grass.
    expect(expectedStepMs(134, 150, true, creature.diagonalStepCost(0x40000001))).toBe(3357);
  });
});

describe('other creatures walk tile by tile', () => {
  it.each([
    ['as recorded', TROLL],
    ['with 30-80 ms of jitter', jittered(TROLL)],
    ['after a 0.7 s stall', stalled(TROLL, 4600, 700)],
    ['with jitter and two moves bunched by a 2 s stall', stalled(jittered(TROLL), 4500, 2000)],
  ])('%s', (_name, moves) => {
    const steps = trollSteps(moves);
    const frames = draw(steps);
    expect(tilesVisited(frames)).toEqual(path(steps));
    expect(diagonalFrames(frames)).toEqual([]);
    // The quickest tile (ground 110) takes 873 ms; catching up at most doubles that.
    expect(topSpeed(frames)).toBeLessThanOrEqual(2 * 1000 / 873 + 0.01);
  });

  it('is back on schedule a few steps after a stall', () => {
    const late = draw(trollSteps(stalled(TROLL, 4500, 2000)));
    const onTime = draw(trollSteps(TROLL));
    const from = late.findIndex(({ t }) => t > 12500);
    const gap = Math.max(...late.slice(from).map((f, i) =>
      Math.abs(f.x - onTime[from + i].x) + Math.abs(f.y - onTime[from + i].y)));
    expect(gap).toBeLessThan(0.1);
  });

  it('two quick steps, right then down, are two glides that each face their way', () => {
    const steps = [{ at: 1000, x: 1, y: 0, stepMs: 700 }, { at: 1005, x: 1, y: 1, stepMs: 700 }];
    const frames = draw(steps);
    expect(tilesVisited(frames)).toEqual(['0,0', '1,0', '1,1']);
    expect(diagonalFrames(frames)).toEqual([]);
    const right = frames.filter((f) => f.moving && f.x < 1);
    expect(right.length * FRAME_MS).toBeGreaterThan(650);
    // The world already says "facing south"; the sprite turns with the second glide.
    expect(new Set(right.slice(1).map((f) => f.facing))).toEqual(new Set([1]));
    const down = frames.filter((f) => f.moving && f.x === 1 && f.y > 0);
    expect(down.length * FRAME_MS).toBeGreaterThan(0.7 * 700);
  });

  it('a single step looks where it goes until it ends, whatever the server turns the creature to meanwhile (#451)', () => {
    for (const [x, y, way] of [[-1, 0, 3], [0, -1, 0], [1, 0, 1], [0, 1, 2]] as const) {
      const frames = draw([{ at: 1000, x, y, stepMs: 700 }]);
      const moving = frames.filter((f) => f.moving);
      expect(moving.length * FRAME_MS).toBeGreaterThan(650);
      expect(new Set(moving.map((f) => f.facing))).toEqual(new Set([way]));
      expect(frames[frames.length - 1].facing).toBeUndefined(); // Standing still: as the server says.
    }
  });

  it('a real diagonal is one glide over the longer time', () => {
    const stepMs = expectedStepMs(134, 150, true, 3);
    const moving = draw([{ at: 1000, x: 1, y: 1, stepMs }]).filter((f) => f.moving);
    expect(moving.length * FRAME_MS).toBeCloseTo(3357, -2);
    for (const f of moving) expect(f.x).toBeCloseTo(f.y, 5);
    expect(new Set(moving.map((f) => f.facing))).toEqual(new Set([1])); // Tibia has no diagonal looks: to the side.
  });

  it('a speed change mid-walk only affects the steps after it', () => {
    // Hasted during the first step: the server moves it on after 400 ms instead of 1000.
    const frames = draw([
      { at: 1000, x: 1, y: 0, stepMs: 1000 },
      { at: 1400, x: 2, y: 0, stepMs: 400 },
      { at: 1800, x: 3, y: 0, stepMs: 400 },
      { at: 2200, x: 4, y: 0, stepMs: 400 },
    ]);
    expect(tilesVisited(frames)).toEqual(['0,0', '1,0', '2,0', '3,0', '4,0']);
    expect(topSpeed(frames)).toBeLessThanOrEqual(2 * 1000 / 400 + 0.01);
    expect(topSpeed(frames.filter(({ x }) => x < 1))).toBeCloseTo(1, 1);
  });

  it('a push in the middle of a step is walked after that step', () => {
    const steps = [{ at: 1000, x: 1, y: 0, stepMs: STEP_MS }, { at: 1300, x: 1, y: -1, stepMs: STEP_MS }];
    const frames = draw(steps);
    expect(tilesVisited(frames)).toEqual(['0,0', '1,0', '1,-1']);
    expect(topSpeed(frames)).toBeLessThanOrEqual(1000 / (0.75 * STEP_MS) + 0.01);
    expect(diagonalFrames(frames)).toEqual([]);
    expect(new Set(frames.filter((f) => f.moving && f.y < 0).map((f) => f.facing))).toEqual(new Set([0]));
  });

  it('a floor change shows the new floor at once, also with steps waiting', () => {
    const frames = draw([
      { at: 1000, x: 1, y: 0, stepMs: 700 }, { at: 1001, x: 2, y: 0, stepMs: 700 },
      { at: 1500, x: 3, y: 1, z: 6, stepMs: 700 },
    ]);
    const there = frames.find(({ t }) => t >= 1500);
    expect(there).toMatchObject({ x: 3, y: 1, moving: false });
    expect(there?.facing).toBeUndefined();
  });

  it('a teleport snaps without gliding', () => {
    const frames = draw([{ at: 1000, x: 1, y: 0, stepMs: 700 }, { at: 1100, x: 9, y: 4, stepMs: 700 }]);
    const there = frames.find(({ t }) => t >= 1100 + RENDER_DELAY_MS);
    expect(there).toMatchObject({ x: 9, y: 4, moving: false });
    expect(there?.facing).toBeUndefined();
  });

  it('a teleport drops the waiting steps, and the next step glides from it at once', () => {
    const frames = draw([
      { at: 1000, x: 1, y: 0, stepMs: 700 }, { at: 1001, x: 2, y: 0, stepMs: 700 }, { at: 1002, x: 3, y: 0, stepMs: 700 },
      // Next to (0, 0), the tile it is still leaving.
      { at: 1100, x: 0, y: 1, stepMs: 700 }, { at: 1200, x: 1, y: 1, stepMs: 700 },
    ]);
    const at = (ms: number): Frame => frames.find(({ t }) => t >= ms + RENDER_DELAY_MS)!;
    expect(at(1100)).toMatchObject({ x: 0, y: 1, moving: false });
    expect(at(1200 + 350).x).toBeCloseTo(0.5, 1);
    expect(at(1200 + 700)).toMatchObject({ x: 1, y: 1, moving: false });
    expect(tilesVisited(frames.filter(({ t }) => t >= 1100 + RENDER_DELAY_MS))).toEqual(['0,1', '1,1']);
  });

  it('is never more than a few tiles behind: a longer gap snaps to the newest tile', () => {
    const burst = (n: number): Step[] => Array.from({ length: n }, (_, i) => ({ at: 1000, x: i + 1, y: 0, stepMs: 400 }));
    const walked = MAX_WAITING_STEPS + 1;
    expect(tilesVisited(draw(burst(walked)))).toHaveLength(walked + 1);
    expect(tilesVisited(draw(burst(walked + 1)))).toEqual(['0,0', `${walked + 1},0`]);
  });
});

it('finds a creature where it is drawn, not where the server has it', () => {
  const creature = { id: 7, x: 5, y: 5, z: 7 } as WorldCreature;
  const drawn = [{ node: {}, baseX: 0, baseY: 0, c: creature, isSprite: true }] as unknown as CreatureDisplay[];
  const at = (x: number, y: number, z = 7) => creatureDrawnAt(drawn, () => ({ x: 3.5, y: 5 }), x, y, z)?.id;
  expect(at(3.6, 5.5)).toBe(7);
  expect(at(4.4, 5.5)).toBe(7);
  expect(at(5.5, 5.5)).toBeUndefined();
  expect(at(3.6, 5.5, 6)).toBeUndefined();
});

describe('creatures that leave and enter the screen', () => {
  const buffer = (): Map<number, PlaybackBuffer> =>
    new Map([[1, { samples: [{ x: 0, y: 0, z: 7, at: 0 }], cadence: STEP_GLIDE_DEFAULT_MS }]]);

  it('forgets where a creature was once it has been gone, so it does not glide in from there', () => {
    const playback = buffer();
    forgetGoneCreatures(playback, () => false, 1000);
    // No frame ran while it was away: the scene was idle.
    forgetGoneCreatures(playback, () => true, 6000);
    expect(playback.has(1)).toBe(false);
  });

  it('keeps it through the remove and re-add of one server move', () => {
    const playback = buffer();
    forgetGoneCreatures(playback, () => false, 1000);
    forgetGoneCreatures(playback, () => true, 1005);
    forgetGoneCreatures(playback, () => true, 6000);
    expect(playback.has(1)).toBe(true);
  });
});

it('two moves of one creature in one packet reach the renderer as two steps', () => {
  const world = new GameWorld(new GameProtocol86());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  const creature = { id: 0x40000001, name: 'rat', health: 100, direction: 0, speed: 134, lightLevel: 0, lightColor: 0, outfit: {} };
  for (const [x, y] of [[100, 200], [101, 200], [101, 201]]) {
    const creatures = x === 100 ? [creature] : [];
    // @ts-expect-error private state
    world.setTile({ x, y, z: 7, items: [{ id: 100 }], creatures, things: [{ kind: 'item', item: { id: 100 } }, ...creatures.map((c) => ({ kind: 'creature', creature: c }))] });
  }
  const seen: string[] = [];
  world.onChange = () => { const c = world.getCreature(creature.id)!; seen.push(`${c.x},${c.y}`); };
  const out = new OutputPacket();
  for (const [x, y, toX, toY] of [[100, 200, 101, 200], [101, 200, 101, 201]]) {
    out.addU8(0x6d);
    out.addPosition(x, y, 7);
    out.addU8(1);
    out.addPosition(toX, toY, 7);
  }
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  expect(seen).toEqual(['101,200', '101,201']);
});
