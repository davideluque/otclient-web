import { describe, it, expect, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { visibleTilesBelow } from '../lib/render/floorOcclusion';
import { drawnFloorsBelow } from '../lib/render/floorStack';
import { DatAttr, ThingCategory } from '../lib/dat';
import type { ThingType } from '../lib/dat';
import type { MapTile } from '../lib/net/common/types';

function makeDatItem(clientId: number, attrIds: number[], dims?: { w: number; h: number }): ThingType {
  return {
    id: clientId,
    category: ThingCategory.Item,
    attrs: new Map(attrIds.map((a) => [a, true])),
    frameGroup: {
      width: dims?.w ?? 1, height: dims?.h ?? 1, exactSize: 32, layers: 1,
      numPatternX: 1, numPatternY: 1, numPatternZ: 1,
      animationPhases: 1, spriteIds: [1],
    },
  };
}

const FULL_GROUND = 100; // solid dirt/rock — occludes
const GROUND = 200;      // walkable ground without FullGround — never occludes
const STAIRS_2X2 = 300;  // a 64×64 sprite leaning one tile up-left of its anchor

const COUNTER = 400, BOX = 500, BORDER = 600, SHIFTED = 700, TOP = 800;
const shifted = makeDatItem(SHIFTED, []);
shifted.attrs.set(DatAttr.Displacement, { x: 20, y: 0 });
const counter = makeDatItem(COUNTER, []);
counter.attrs.set(DatAttr.Elevation, 16);

const datIndex = new Map<number, ThingType>([
  [BORDER, makeDatItem(BORDER, [DatAttr.GroundBorder])],
  [SHIFTED, shifted], [TOP, makeDatItem(TOP, [DatAttr.OnTop])],
  [COUNTER, counter], [BOX, makeDatItem(BOX, [])],
  [FULL_GROUND, makeDatItem(FULL_GROUND, [DatAttr.Ground, DatAttr.FullGround])],
  [GROUND, makeDatItem(GROUND, [DatAttr.Ground])],
  [STAIRS_2X2, makeDatItem(STAIRS_2X2, [], { w: 2, h: 2 })],
]);

function tile(x: number, y: number, z: number, itemIds: number[]): MapTile {
  const items = itemIds.map((id) => ({ id }));
  return {
    x, y, z,
    things: items.map((item) => ({ kind: 'item' as const, item })),
    items,
    creatures: [],
  };
}

function put(world: GameWorld, t: MapTile): void {
  // @ts-expect-error Feed the same path as an incoming map description.
  world.setTile(t);
}

function worldWith(tiles: MapTile[]): GameWorld {
  const world = new GameWorld(new GameProtocol());
  for (const t of tiles) put(world, t);
  world.setDatIndex(datIndex);
  return world;
}

function countGroundLookups(world: GameWorld) {
  const rows = new Set([...world.knownTiles()].map(t => world.tileRow(t.y, t.z)!));
  const lookups = [...rows].map(row => vi.spyOn(row, 'get'));
  return () => lookups.reduce((sum, lookup) => sum + lookup.mock.calls.length, 0);
}

describe('visibleTilesBelow', () => {
  it('matches an exhaustive scan of eight floors with holes, visiting only the remaining openings for ground', () => {
    const tiles: MapTile[] = [];
    for (let z = 0; z <= 7; z++) {
      for (let y = 30; y < 50; y++) {
        for (let x = 30; x < 54; x++) {
          // One shaft down to z=7. Another closes at z=3.
          if (x === 35 && y === 35 && z < 7) continue;
          const items = x === 43 && y === 40 && z < 3 ? [GROUND, BORDER] : [FULL_GROUND];
          if ((x === 36 && y === 36 && z === 7) || (x === 44 && y === 41 && z === 4)) items.push(STAIRS_2X2);
          tiles.push(tile(x - z, y - z, z, items));
        }
      }
    }
    const world = worldWith(tiles);
    const visits = countGroundLookups(world);
    const visible = visibleTilesBelow(world, datIndex, 30, 30, 53, 49, drawnFloorsBelow(0), 0);
    expect(visits()).toBe(24 * 20 + 7 + 3);

    // Independent reference: inspect every anchor on every floor. The
    // opening at (35,35) shows a stair corner, the closed shaft hides one.
    const expected: MapTile[] = [];
    const covered = new Set<string>();
    for (let z = 0; z <= 7; z++) {
      const floor = tiles.filter(t => t.z === z);
      for (const t of floor) {
        const x = t.x + z, y = t.y + z;
        const cells = [`${x},${y}`];
        if (t.items.some(i => i.id === STAIRS_2X2)) cells.push(`${x-1},${y}`, `${x},${y-1}`, `${x-1},${y-1}`);
        if (cells.some(cell => !covered.has(cell))) expected.push(t);
      }
      for (const t of floor) {
        if (t.items.some(i => i.id === FULL_GROUND)) covered.add(`${t.x + z},${t.y + z}`);
      }
    }
    expect([...visible.values()].flat()).toEqual(expected);
  });

  it('builds no list or ground beneath a sealed floor, and follows a hole as it opens and closes', () => {
    const ground = tile(13, 13, 7, [FULL_GROUND]);
    const world = worldWith([tile(20, 20, 0, [GROUND, FULL_GROUND]), ground]);
    const visits = countGroundLookups(world);
    const scan = () => visibleTilesBelow(world, datIndex, 20, 20, 20, 20, drawnFloorsBelow(0), 0);
    expect([...scan().keys()]).toEqual([0]);
    expect(visits()).toBe(1);
    put(world, tile(20, 20, 0, [GROUND, BORDER]));
    expect(scan().get(7)).toEqual([ground]);
    put(world, tile(18, 18, 2, [FULL_GROUND]));
    expect([...scan().keys()]).toEqual([0, 2]);
  });

  it('uses clean shallower floors for cover and keeps tiles at the same world location', () => {
    const visible = tile(20, 20, 11, [GROUND]);
    const world = worldWith([
      tile(20, 20, 9, [FULL_GROUND]), tile(19, 19, 10, [GROUND]),
      tile(18, 18, 11, [GROUND]), visible, tile(21, 21, 11, [GROUND]),
    ]);
    const result = visibleTilesBelow(world, datIndex, 20, 20, 22, 22, [11], 9);
    expect(result).toEqual(new Map([[11, [visible]]]));
  });

  it('checks a covered anchor against the entire picture in paint order, before its own floor closes holes', () => {
    const world = worldWith([tile(10, 10, 0, [GROUND])]);
    for (let y = 10; y <= 12; y++) {
      for (let x = 10; x <= 12; x++) {
        if (x !== 10 || y !== 10) put(world, tile(x, y, 0, [FULL_GROUND]));
      }
    }
    put(world, tile(9, 9, 1, [FULL_GROUND]));
    const shows = (x: number, y: number, ...items: number[]) => {
      const t = tile(x - 1, y - 1, 1, items);
      put(world, t);
      return visibleTilesBelow(world, datIndex, 10, 10, 12, 12, [1, 0], 0).get(1)!.includes(t);
    };
    expect(shows(11, 11, STAIRS_2X2)).toBe(true);
    expect(shows(12, 12, STAIRS_2X2)).toBe(false);
    // Down items arrive newest first. The counter raises the item above it.
    expect(shows(11, 11, BOX, COUNTER)).toBe(true);
    expect(shows(11, 11, TOP, COUNTER)).toBe(false);
    expect(shows(12, 12, STAIRS_2X2, COUNTER)).toBe(true);
    expect(shows(12, 11, SHIFTED, COUNTER)).toBe(true); // 20 + 16 pixels left
    expect(shows(12, 11, SHIFTED)).toBe(false);
    expect(shows(11, 10, SHIFTED)).toBe(true);
    expect(shows(11, 10, BOX)).toBe(false);
  });

  it('keeps an overhang beyond the northwest boundary where coverage is unknown', () => {
    const stairs = tile(9, 9, 1, [STAIRS_2X2]);
    const world = worldWith([tile(10, 10, 0, [FULL_GROUND]), stairs]);
    expect(visibleTilesBelow(world, datIndex, 10, 10, 10, 10, [1, 0], 0).get(1)).toEqual([stairs]);
  });
});
