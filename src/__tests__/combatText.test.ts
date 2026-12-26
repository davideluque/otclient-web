import { describe, expect, it, vi } from 'vitest';
import { Container, Graphics } from 'pixi.js';
import type { GameWorld } from '../lib/GameWorld';
import { CombatTextRenderer, TEXT_RISE_PX, textJitterPx, textMotionAt, textSide } from '../lib/jamera/combatText';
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

describe('textJitterPx', () => {
  it('is deterministic for a given start stamp', () => {
    expect(textJitterPx(5000)).toBe(textJitterPx(5000));
  });

  it('stays within ±6 px', () => {
    for (let startedAt = 0; startedAt < 40; startedAt += 1.7) {
      const j = textJitterPx(startedAt);
      expect(j).toBeGreaterThanOrEqual(-6);
      expect(j).toBeLessThanOrEqual(6);
    }
  });

  it('spreads nearby stamps apart', () => {
    expect(textJitterPx(5000)).not.toBe(textJitterPx(5003));
  });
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

describe('textSide', () => {
  // A creature on tile (10, 10), its number 20 by 16 px; names are 11 px high.
  const centerX = 10.5 * 32, tileY = 10 * 32;
  const name = (tileX: number, tileYy: number, width: number) =>
    ({ x: (tileX + 0.5) * 32 - width / 2, y: tileYy * 32 - 26, width, height: 16 });

  it('is the right side, where even a very long name above stays free', () => {
    expect(textSide(centerX, tileY, 16, 20, 16, [name(10, 10, 160)])).toBe(1);
  });

  it('is the left side when a name stands on the right', () => {
    expect(textSide(centerX, tileY, 16, 20, 16, [name(10, 10, 40), name(11, 11, 40)])).toBe(-1);
    expect(textSide(centerX, tileY, 16, 20, 16, [name(9, 11, 40)])).toBe(1);
  });
});

describe('textSide at the edges', () => {
  const centerX = 10.5 * 32, tileY = 10 * 32;
  it('points inwards where the other side would leave the picture', () => {
    const all = { left: 0, right: 11 * 32 };
    expect(textSide(centerX, tileY, 16, 20, 16, [], all)).toBe(-1);
    expect(textSide(centerX, tileY, 16, 20, 16, [], { left: 10 * 32, right: 20 * 32 })).toBe(1);
    // Even next to a name: a number out of the picture says nothing.
    expect(textSide(centerX, tileY, 16, 20, 16, [{ x: 9 * 32, y: tileY, width: 30, height: 16 }], all)).toBe(-1);
  });
  it('counts the outward jitter', () => {
    const near = [{ x: 11 * 32 + 23, y: tileY, width: 30, height: 16 }];
    expect(textSide(centerX, tileY, 16, 20, 16, near)).toBe(1);
    expect(textSide(centerX, tileY, 22, 20, 16, near)).toBe(-1);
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
