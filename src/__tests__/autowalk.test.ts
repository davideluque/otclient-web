import { describe, expect, it } from 'vitest';
import { findWalkRoute, isWorldTileWalkable } from '../lib/jamera/autowalk';
import { DatAttr, type ThingType } from '../lib/dat';
import type { GameWorld } from '../lib/GameWorld';
import type { MapTile } from '../lib/net/common/types';

/**
 * World fixture: a small grid of described tiles around the player.
 * Item id 1 = plain ground, id 9 = a wall (NotWalkable in the dat).
 */
function makeWorld(
  grid: string[], // rows of '.', '#' (wall), ' ' (undescribed), 'M' (monster), 'S' (stair), '~' (slow ground), '=' (road)
  px: number, py: number,
): { world: GameWorld; datIndex: Map<number, ThingType> } {
  const tiles = new Map<string, MapTile>();
  const creatures: Array<{ id: number; x: number; y: number; z: number }> = [];
  let nextId = 100;
  grid.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === ' ') return;
      const item = { id: ch === '#' ? 9 : ch === 'S' ? 5 : ch === '~' ? 2 : ch === '=' ? 3 : 1 };
      const tile: MapTile = { x, y, z: 7, things: [{ kind: 'item', item }], items: [item], creatures: [] };
      if (ch === 'M') {
        const id = nextId++;
        const creature = { id } as MapTile['creatures'][number];
        tile.things.push({ kind: 'creature', creature });
        tile.creatures.push(creature);
        creatures.push({ id, x, y, z: 7 });
      }
      tiles.set(`${x}:${y}:7`, tile);
    });
  });
  const world = {
    playerX: px, playerY: py, playerZ: 7, playerCreatureId: 1,
    getTile: (x: number, y: number, z: number) => tiles.get(`${x}:${y}:${z}`),
  } as unknown as GameWorld;

  const wall: ThingType = { id: 9, attrs: new Map([[DatAttr.NotWalkable, true]]) } as unknown as ThingType;
  const ground: ThingType = { id: 1, attrs: new Map() } as unknown as ThingType;
  // Real stairs flag NotWalkable in the .dat too — walkability must
  // bypass it only via the OTB floor-change knowledge.
  const stair: ThingType = { id: 5, attrs: new Map([[DatAttr.NotWalkable, true]]) } as unknown as ThingType;
  const datIndex = new Map<number, ThingType>([[1, ground], [9, wall], [5, stair],
    [2, { id: 2, attrs: new Map([[DatAttr.Ground, 500]]) } as unknown as ThingType],
    [3, { id: 3, attrs: new Map([[DatAttr.Ground, 70]]) } as unknown as ThingType]]);
  return { world, datIndex };
}

describe('isWorldTileWalkable', () => {
  it('blocks undescribed tiles, walls, and empty tiles; allows ground', () => {
    const { world, datIndex } = makeWorld(['.#', '. '], 0, 0);
    expect(isWorldTileWalkable(world, datIndex, 0, 0, 7)).toBe(true);
    expect(isWorldTileWalkable(world, datIndex, 1, 0, 7)).toBe(false); // wall
    expect(isWorldTileWalkable(world, datIndex, 1, 1, 7)).toBe(false); // undescribed
    expect(isWorldTileWalkable(world, datIndex, 5, 5, 7)).toBe(false); // off-map
  });
});

describe('findWalkRoute', () => {
  it('routes straight east over open ground', () => {
    const { world, datIndex } = makeWorld(['....'], 0, 0);
    expect(findWalkRoute(world, datIndex, 3, 0)).toEqual([1, 1, 1]); // E E E
  });

  it('routes around a wall', () => {
    const { world, datIndex } = makeWorld([
      '.#.',
      '...',
    ], 0, 0);
    // Four straight steps cost less than two diagonal ones.
    expect(findWalkRoute(world, datIndex, 2, 0)).toEqual([2, 1, 1, 0]);
  });

  it('returns null for unreachable or unknown goals, [] when already there', () => {
    const { world, datIndex } = makeWorld([
      '.#.',
      ' # ',
    ], 0, 0);
    expect(findWalkRoute(world, datIndex, 2, 0)).toBeNull(); // walled off
    expect(findWalkRoute(world, datIndex, 9, 9)).toBeNull(); // unknown tile
    expect(findWalkRoute(world, datIndex, 0, 0)).toEqual([]);
  });

  it('paths around creatures but allows a creature on the goal tile', () => {
    const { world, datIndex } = makeWorld([
      '.M.',
      '...',
    ], 0, 0);
    // The rat at 1,0 blocks the direct route; goal 2,0 goes around.
    expect(findWalkRoute(world, datIndex, 2, 0)).toEqual([2, 1, 1, 0]);
    // Walking TO the rat's tile is allowed (server stops adjacent).
    expect(findWalkRoute(world, datIndex, 1, 0)).toEqual([1]);
  });

  it('walks around the corner where a side is free, and diagonally where that is the shorter way', () => {
    const open = makeWorld(['...', '.M.'], 0, 1);
    expect(findWalkRoute(open.world, open.datIndex, 2, 0)).toEqual([0, 1, 1]);
    const closed = makeWorld(['#..', '.M.', '...'], 0, 1);
    expect(findWalkRoute(closed.world, closed.datIndex, 2, 0)).toEqual([4, 1]);
  });

  it('goes diagonally between two blocked tiles, as the servers allow', () => {
    const { world, datIndex } = makeWorld(['.#.', '#..', '...'], 0, 0);
    expect(findWalkRoute(world, datIndex, 2, 2)).toHaveLength(3);
    expect(findWalkRoute(world, datIndex, 2, 2)![0]).toBe(5);
  });

  it('takes the road around slow ground, and crosses it where the road is far longer', () => {
    const road = makeWorld(['.~~~.', '====='], 0, 0);
    expect(findWalkRoute(road.world, road.datIndex, 4, 0)).toEqual([2, 1, 1, 1, 1, 0]);
    const swamp = makeWorld(['.~.', '.#.', '.#.', '.#.', '...'], 0, 0);
    expect(findWalkRoute(swamp.world, swamp.datIndex, 2, 0)).toEqual([1, 1]);
  });

  it('keeps open-ground paths cardinal — no zig-zagging across free tiles', () => {
    const { world, datIndex } = makeWorld([
      '...',
      '...',
      '...',
    ], 0, 0);
    const route = findWalkRoute(world, datIndex, 2, 2);
    expect(route).toHaveLength(4);
    expect(route!.every((dir) => dir <= 3)).toBe(true);
  });

  it('finds the way through slow ground beside a wide field of fast ground, and ends every search', () => {
    const field = Array.from({ length: 60 }, () => '='.repeat(60)), row = (cells: string) => cells.padEnd(60, '#');
    const grid = [row('.' + '~'.repeat(11) + '.'), row('.###########'), ...field];
    const { world, datIndex } = makeWorld(grid, 0, 0);
    expect(findWalkRoute(world, datIndex, 12, 0)).toEqual(Array(12).fill(1));
    expect(findWalkRoute(world, datIndex, 40, 30)).toBeNull(); // Farther than one can click.
  });

  it('reaches the four tiles straight beside in one step, and the four diagonal ones in two straight steps', () => {
    const { world, datIndex } = makeWorld(['...', '...', '...'], 1, 1);
    const ways = ([[1, 0], [2, 1], [1, 2], [0, 1], [2, 0], [2, 2], [0, 2], [0, 0]] as const).map(([x, y]) => findWalkRoute(world, datIndex, x, y));
    expect(ways.slice(0, 4)).toEqual([[0], [1], [2], [3]]);
    expect(ways.slice(4).map(way => way!.sort())).toEqual([[0, 1], [1, 2], [2, 3], [0, 3]]);
  });

  it('goes to a tile diagonally beside around the free corner, and in one step only between two blocked ones', () => {
    const oneFree = makeWorld(['.#', '..'], 1, 1);
    expect(findWalkRoute(oneFree.world, oneFree.datIndex, 0, 0)).toEqual([3, 0]);
    const noneFree = makeWorld(['.#', '#.'], 1, 1);
    expect(findWalkRoute(noneFree.world, noneFree.datIndex, 0, 0)).toEqual([7]);
  });
});

describe('floor-change tiles (stairs, holes)', () => {
  const FLOOR_CHANGE_IDS = new Set([5]);

  it('a stair is a valid goal despite its NotWalkable .dat flag', () => {
    const { world, datIndex } = makeWorld(['..S'], 0, 0);
    expect(findWalkRoute(world, datIndex, 2, 0)).toBeNull(); // regression shape
    expect(findWalkRoute(world, datIndex, 2, 0, FLOOR_CHANGE_IDS)).toEqual([1, 1]);
  });

  it('never routes THROUGH a stair to reach ground behind it', () => {
    // Detour south exists; the direct path through S must be refused.
    const { world, datIndex } = makeWorld(['.S.', '...'], 0, 0);
    const route = findWalkRoute(world, datIndex, 2, 0, FLOOR_CHANGE_IDS);
    expect(route).toEqual([2, 1, 1, 0]); // around, not across
  });

  it('a boxed-in stair behind walls stays unreachable', () => {
    const { world, datIndex } = makeWorld(['.#S'], 0, 0);
    expect(findWalkRoute(world, datIndex, 2, 0, FLOOR_CHANGE_IDS)).toBeNull();
  });
});
