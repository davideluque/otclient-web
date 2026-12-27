import { describe, expect, it, vi } from 'vitest';
import { Container, Graphics } from 'pixi.js';
import type { GameWorld } from '../lib/GameWorld';
import { CombatTextRenderer, TEXT_RISE_PX, textMotionAt, textPlace, type View } from '../lib/jamera/combatText';
import { missilePattern, shotProgressAt } from '../lib/render/effects';
import { ANIMATED_TEXT_TTL_MS, DISTANCE_SHOT_TTL_MS } from '../lib/GameWorld';

// No canvas here to measure text with: every number is 20 by 16 pixels.
vi.mock('../lib/render/worldText', async (original) => {
  const { Container, Graphics } = await import('pixi.js');
  return { ...await original<typeof import('../lib/render/worldText')>(), createWorldText: () => {
    const text = Object.assign(new Container(), { text: '', style: null, anchor: { set: () => {} } });
    text.addChild(new Graphics().rect(0, 0, 20, 16).fill(0xffffff));
    return text;
  } };
});

describe('textMotionAt', () => {
  it('starts at the tile, fully opaque', () => {
    expect(textMotionAt(5000, 5000)).toEqual({ rise: 0, alpha: 1 });
  });

  it('rises linearly to TEXT_RISE_PX over the text lifetime', () => {
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS / 2, 5000).rise).toBeCloseTo(TEXT_RISE_PX / 2, 5);
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS, 5000).rise).toBe(TEXT_RISE_PX);
  });

  it('holds full alpha through 75% of life, then fades to 0', () => {
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS * 0.75, 5000).alpha).toBe(1);
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS * 0.875, 5000).alpha).toBeCloseTo(0.5, 5);
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS, 5000).alpha).toBe(0);
  });

  it('clamps past the lifetime instead of overshooting', () => {
    expect(textMotionAt(5000 + ANIMATED_TEXT_TTL_MS * 3, 5000)).toEqual({ rise: TEXT_RISE_PX, alpha: 0 });
  });
});

describe('the side of a number', () => {
  // A creature on tile (10, 10), its number 20 by 16 px; names are 11 px high.
  const centerX = 10.5 * 32, tileY = 10 * 32;
  const name = (tileX: number, tileYy: number, width: number) =>
    ({ x: (tileX + 0.5) * 32 - width / 2, y: tileYy * 32 - 26, width, height: 16 });

  it('is the right side, where even a very long name above stays free', () => {
    expect(textPlace(centerX, tileY, 20, 16, [name(10, 10, 160)]).side).toBe(1);
  });

  it('is the left side when a name stands on the right', () => {
    expect(textPlace(centerX, tileY, 20, 16, [name(10, 10, 40), name(11, 11, 40)]).side).toBe(-1);
    expect(textPlace(centerX, tileY, 20, 16, [name(9, 11, 40)]).side).toBe(1);
  });
});

describe('the side of a number at the edges', () => {
  const centerX = 10.5 * 32, tileY = 10 * 32;
  it('points inwards where the other side would leave the picture', () => {
    const all = { left: 0, right: 11 * 32, bottom: Infinity };
    expect(textPlace(centerX, tileY, 20, 16, [], [], 0, all).side).toBe(-1);
    expect(textPlace(centerX, tileY, 20, 16, [], [], 0, { left: 10 * 32, right: 20 * 32, bottom: Infinity }).side).toBe(1);
    // Even next to a name: a number out of the picture says nothing.
    expect(textPlace(centerX, tileY, 20, 16, [{ x: 9 * 32, y: tileY, width: 30, height: 16 }], [], 0, all).side).toBe(-1);
  });
});

describe('CombatTextRenderer', () => {
  it('keeps every number of one frame off the same name', () => {
    const plate = new Container();
    plate.addChild(new Graphics().rect(-20, 0, 40, 16).fill(0xffffff));
    plate.position.set(11.5 * 32, 10 * 32);
    const world = { playerZ: 7, animatedTexts: [0, 1, 2].map(i => ({ x: 10, y: 10, z: 7, color: 180, text: '25', startedAt: 1000 + i })) };
    const texts = new CombatTextRenderer();
    // An iterator that can be read once, like Map.values().
    texts.update(world as unknown as GameWorld, 1000, [{ container: plate }].values());
    const drawn = texts.getContainer().children;
    expect(drawn).toHaveLength(3);
    for (const text of drawn) expect(text.x).toBeLessThan(10 * 32 + 1);
  });
});

describe('numbers that are there together (#1056)', () => {
  interface Hit { x?: number; y?: number; at: number; text?: string }
  /** Draws the hits every 20 ms, and gives their boxes in each picture; a number is 20 by 16 pixels here. */
  function pictures(hits: Hit[], view?: View) {
    const entries = hits.map(({ x = 10, y = 10, at, text = '25' }) => ({ x, y, z: 7, color: 180, text, startedAt: 1000 + at }));
    const world = { playerZ: 7, animatedTexts: [] as typeof entries }, texts = new CombatTextRenderer();
    const all: { id: number; left: number; bottom: number }[][] = [];
    for (let now = 1000; now < 1000 + ANIMATED_TEXT_TTL_MS + Math.max(...hits.map(hit => hit.at)); now += 20) {
      world.animatedTexts = entries.filter(entry => entry.startedAt <= now && now < entry.startedAt + ANIMATED_TEXT_TTL_MS);
      texts.update(world as unknown as GameWorld, now, [], view);
      all.push(world.animatedTexts.map((entry, i) => {
        const { x, y } = texts.getContainer().children[i];
        return { id: entries.indexOf(entry), left: x > (entry.x + .5) * 32 ? x : x - 20, bottom: y };
      }));
    }
    return all;
  }
  /** Every two that lie on each other in some picture. */
  const covered = (all: ReturnType<typeof pictures>) => new Set(all.flatMap(shown => shown.flatMap((a, i) => shown.slice(i + 1)
    .filter(b => Math.abs(a.left - b.left) < 19.9 && Math.abs(a.bottom - b.bottom) < 15.9).map(b => a.id + ' and ' + b.id))));

  it.each<[string, Hit[]]>([
    ['two of one hit', [{ at: 0 }, { at: 0 }]],
    ['six at once', Array.from({ length: 6 }, () => ({ at: 0 }))],
    ['one shortly after the other', [{ at: 0 }, { at: 100 }, { at: 220 }, { at: 400 }]],
    ['a fight with many', Array.from({ length: 12 }, (_, i) => ({ at: i * 170 }))],
    ['two creatures one above the other', [{ at: 0, y: 11 }, { at: 500 }, { at: 600, y: 11 }, { at: 900 }]],
  ])('never cover each other: %s', (_name, hits) => {
    expect([...covered(pictures(hits))]).toEqual([]);
  });

  it('never cover each other on the tile between two creatures', () => {
    // At the right edge of the picture the second one can only point left.
    const all = pictures([{ at: 0 }, { x: 12, at: 0 }], { left: 0, right: 13 * 32, bottom: Infinity });
    expect(all[0][1].left).toBeLessThan(12 * 32);
    expect([...covered(all)]).toEqual([]);
  });

  it('take the other side first, and stay close to their creature', () => {
    const first = pictures(Array.from({ length: 6 }, () => ({ at: 0 })))[0], right = first[0].left;
    expect(first[1].left).toBeLessThan(right);
    expect(first[1].bottom).toBe(first[0].bottom);
    // Two lines lower at most.
    expect(Math.max(...first.map(({ bottom }) => bottom)) - first[0].bottom).toBeLessThanOrEqual(32);
  });

  it('stay in the picture and near their creature when too many come at once', () => {
    const many = Array.from({ length: 40 }, () => ({ at: 0 }));
    // In the corner at the bottom right, on the last row that shows.
    for (const { left, bottom } of pictures(many, { left: 0, right: 11 * 32, bottom: 11 * 32 })[0]) {
      expect(left).toBeLessThan(10 * 32 + 1);
      expect(bottom).toBeLessThanOrEqual(11 * 32);
    }
    const free = pictures(many)[0];
    expect(Math.max(...free.map(({ bottom }) => bottom)) - free[0].bottom).toBeLessThanOrEqual(4 * 16);
    // The newest one lies in the usual place.
    expect(free[39]).toMatchObject({ left: free[0].left, bottom: free[0].bottom });
  });

  it('only rise, whatever comes and goes around them', () => {
    const last = new Map<number, { left: number; bottom: number }>();
    for (const shown of pictures(Array.from({ length: 12 }, (_, i) => ({ at: i * 130 })))) for (const { id, left, bottom } of shown) {
      const before = last.get(id);
      if (before) { expect(left).toBe(before.left); expect(bottom).toBeLessThan(before.bottom); }
      last.set(id, { left, bottom });
    }
  });

  it('do not care about numbers elsewhere', () => {
    const alone = pictures([{ at: 0 }])[0][0], [, near] = pictures([{ x: 14, at: 0 }, { at: 0 }])[0];
    expect(near.left).toBe(alone.left);
    expect(near.bottom).toBe(alone.bottom);
  });
});

describe('missilePattern', () => {
  // The 3×3 grid: patX = west/none/east (0/1/2), patY = north/none/south.
  it.each([
    { name: 'north', dx: 0, dy: -1, patX: 1, patY: 0 },
    { name: 'northeast', dx: 1, dy: -1, patX: 2, patY: 0 },
    { name: 'east', dx: 1, dy: 0, patX: 2, patY: 1 },
    { name: 'southeast', dx: 1, dy: 1, patX: 2, patY: 2 },
    { name: 'south', dx: 0, dy: 1, patX: 1, patY: 2 },
    { name: 'southwest', dx: -1, dy: 1, patX: 0, patY: 2 },
    { name: 'west', dx: -1, dy: 0, patX: 0, patY: 1 },
    { name: 'northwest', dx: -1, dy: -1, patX: 0, patY: 0 },
  ])('$name', ({ dx, dy, patX, patY }) => {
    expect(missilePattern(dx, dy)).toEqual({ patX, patY });
  });

  it('snaps oblique shots by angle, not raw delta signs', () => {
    expect(missilePattern(7, 1)).toEqual({ patX: 2, patY: 1 }); // east
    expect(missilePattern(1, 7)).toEqual({ patX: 1, patY: 2 }); // south
    expect(missilePattern(-7, -1)).toEqual({ patX: 0, patY: 1 }); // west
    expect(missilePattern(5, 4)).toEqual({ patX: 2, patY: 2 }); // still southeast
  });

  it('degenerate zero-length shot renders the neutral center sprite', () => {
    expect(missilePattern(0, 0)).toEqual({ patX: 1, patY: 1 });
  });
});

describe('shotProgressAt', () => {
  it('lerps 0 → 1 over the shot lifetime and clamps at both ends', () => {
    expect(shotProgressAt(5000, 5000)).toBe(0);
    expect(shotProgressAt(5000 + DISTANCE_SHOT_TTL_MS / 2, 5000)).toBeCloseTo(0.5, 5);
    expect(shotProgressAt(5000 + DISTANCE_SHOT_TTL_MS, 5000)).toBe(1);
    expect(shotProgressAt(5000 + DISTANCE_SHOT_TTL_MS * 2, 5000)).toBe(1);
    expect(shotProgressAt(4000, 5000)).toBe(0);
  });
});
