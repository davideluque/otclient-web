import { describe, expect, it } from 'vitest';
import { DatAttr, type ThingType } from '../lib/dat';
import type { GameWorld, WorldCreature } from '../lib/GameWorld';
import type { MapTile } from '../lib/net/common/types';
import { createSolidAhead, looksSolid, needsCare } from '../lib/movement/solidAhead';

const GRASS = 100, TREE = 200, STAIRS = 300, FIRE = 400, CARPET = 500;
const thing = (...attrs: number[]) => ({ attrs: new Map(attrs.map((attr) => [attr, true])) }) as unknown as ThingType;
const dat = new Map([[GRASS, thing(DatAttr.Ground)], [TREE, thing(DatAttr.NotWalkable)], [STAIRS, thing(DatAttr.NotWalkable)], [FIRE, thing(DatAttr.NotPathable)], [CARPET, thing()]]);
const to = { x: 101, y: 100, z: 7 };
const NOW = 10_000;

/** `items` null: the server has shown the place and nothing is there. */
function worldWith(items: number[] | null, creatures: Array<Partial<WorldCreature>> = [], selfSteps = 0) {
  const known = new Map(creatures.map((c) => [c.id!, { x: to.x, y: to.y, z: to.z, ...c } as WorldCreature]));
  const tile = items ? { ...to, items: items.map((id) => ({ id })), creatures: creatures.map((c) => ({ id: c.id })) } as unknown as MapTile : undefined;
  return {
    playerCreatureId: 1, selfSteps,
    canSee: ({ x }: { x: number }) => x < 110,
    getTile: (x: number, y: number, z: number) => (x === to.x && y === to.y && z === to.z ? tile : undefined),
    getCreature: (id: number) => known.get(id),
    getAllCreatures: () => [...known.values()],
  } as unknown as GameWorld;
}
const solid = (world: GameWorld, at = to) => looksSolid({ world, dat, floorChangeIds: new Set([STAIRS]), now: NOW }, at);

describe('looksSolid: can the client already see that a step will be refused?', () => {
  it('a tree or a wall is solid, plain ground and a fire field are not', () => {
    expect(solid(worldWith([GRASS, TREE]))).toBe(true);
    expect(solid(worldWith([GRASS]))).toBe(false);
    expect(solid(worldWith([GRASS, FIRE]))).toBe(false);
  });

  it('stairs are walked onto although their picture is marked solid', () => {
    expect(solid(worldWith([GRASS, STAIRS]))).toBe(false);
    expect(solid(worldWith([GRASS, STAIRS, TREE]))).toBe(true);
  });

  it('nobody stands where there is no ground', () => {
    expect(solid(worldWith([CARPET]))).toBe(true);
    expect(solid(worldWith([]))).toBe(true);
    // A hole or a ladder leads on without a ground of its own, and an unknown thing may be one.
    expect(solid(worldWith([STAIRS]))).toBe(false);
    expect(solid(worldWith([999]))).toBe(false);
  });

  it('an empty place in view is solid, a place the client has not been told about is not known to be', () => {
    expect(solid(worldWith(null))).toBe(true);
    expect(solid(worldWith([GRASS, TREE]), { x: 150, y: 100, z: 7 })).toBe(false);
    expect(looksSolid({ world: worldWith(null), dat: undefined, now: NOW }, to)).toBe(false);
  });

  it('a creature that stands is solid, one that walked a moment ago may be leaving', () => {
    expect(solid(worldWith([GRASS], [{ id: 2 }]))).toBe(true);
    expect(solid(worldWith([GRASS], [{ id: 2, lastMoveAt: NOW - 5000 }]))).toBe(true);
    expect(solid(worldWith([GRASS], [{ id: 2, lastMoveAt: NOW - 400 }]))).toBe(false);
    // Two on one tile: the one that stands still blocks.
    expect(solid(worldWith([GRASS], [{ id: 2, lastMoveAt: NOW - 400 }, { id: 3 }]))).toBe(true);
  });

  it('the character itself is never in its own way', () => {
    expect(solid(worldWith([GRASS], [{ id: 1 }]))).toBe(false);
  });

  it('without the item data nothing is known', () => {
    expect(looksSolid({ world: worldWith([GRASS, TREE]), dat: undefined, now: NOW }, to)).toBe(false);
  });
});

describe('what the server refused although it looks free (#949)', () => {
  const memory = (items: number[], creatures: Array<Partial<WorldCreature>> = []) => {
    let world = worldWith(items, creatures), steps = 0;
    const ahead = createSolidAhead(() => ({ world, dat, floorChangeIds: new Set([STAIRS]), now: NOW }));
    return { ahead, 
      becomes: (next: number[], who: Array<Partial<WorldCreature>> = []) => { world = worldWith(next, who, steps); },
      walks: () => { world = worldWith(items, creatures, ++steps); } };
  };

  it('is solid from then on, and no other tile is', () => {
    const { ahead } = memory([GRASS]);
    expect(ahead.solid(to)).toBe(false);
    ahead.refused(to);
    expect(ahead.solid(to)).toBe(true);
    expect(ahead.solid({ ...to, x: 150 })).toBe(false);
  });

  it('until something changes there: a door opens, a creature leaves', () => {
    const door = memory([GRASS, CARPET]);
    door.ahead.refused(to);
    door.becomes([GRASS, FIRE]);
    expect(door.ahead.solid(to)).toBe(false);
    // It had only just come, so it was not taken for solid.
    const crowd = memory([GRASS], [{ id: 2, lastMoveAt: NOW - 400 }]);
    expect(crowd.ahead.solid(to)).toBe(false);
    crowd.ahead.refused(to);
    expect(crowd.ahead.solid(to)).toBe(true);
    crowd.becomes([GRASS]);
    expect(crowd.ahead.solid(to)).toBe(false);
  });

  it('until the character takes a step, so also after it has crossed the tile without asking', () => {
    const lock = memory([GRASS]);
    lock.ahead.refused(to);
    lock.walks(); // Onto it, by a route: nobody asked `solid`.
    lock.walks(); // And off again. The tile looks as it did.
    expect(lock.ahead.solid(to)).toBe(false);
  });
});

describe('needsCare: a tile to stop before in time', () => {
  const care = (world: GameWorld) => needsCare({ world, dat, floorChangeIds: new Set([STAIRS]), now: NOW }, to);
  it('a burning field and stairs are, plain ground is not', () => {
    expect(care(worldWith([GRASS]))).toBe(false);
    expect(care(worldWith([GRASS, FIRE]))).toBe(true);
    expect(care(worldWith([GRASS, STAIRS]))).toBe(true);
  });

  it('so is a tile with a creature on it or next to it, on the same floor, but not for the character itself', () => {
    expect(care(worldWith([GRASS], [{ id: 2, x: to.x + 1, y: to.y - 1 }]))).toBe(true);
    expect(care(worldWith([GRASS], [{ id: 2, x: to.x + 2 }]))).toBe(false);
    expect(care(worldWith([GRASS], [{ id: 2, z: to.z - 1 }]))).toBe(false);
    expect(care(worldWith([GRASS], [{ id: 1 }]))).toBe(false);
  });
});
