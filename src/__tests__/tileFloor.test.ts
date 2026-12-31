// @vitest-environment happy-dom
import { Container, Texture, type Sprite } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { tilePositionKey } from '../constants';
import { DatAttr, ThingCategory, type ThingType } from '../lib/dat';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { MapTile } from '../lib/net/common/types';
import { creatureDrawOrder, TileFloor, underRoof } from '../lib/render/tileFloor';
import type { ResolvedTile } from '../lib/tileMap';
import type { AnimatedSprite } from '../lib/tileRenderer';

const torch: ThingType = {
  id: 100, category: ThingCategory.Item, attrs: new Map(),
  frameGroup: {
    width: 1, height: 1, exactSize: 32, layers: 1, numPatternX: 1,
    numPatternY: 1, numPatternZ: 1, animationPhases: 2, spriteIds: [1, 2],
  },
};
const types = new Map([[100, torch], [101, { ...torch, id: 101 }]]);
function tile(x: number, y: number, ids = [100]): ResolvedTile {
  return { x, y, z: 7, flags: 0, items: ids.map(clientId => ({ clientId })) };
}
function region(left: number): ResolvedTile[] {
  return Array.from({ length: 600 }, (_, n) => tile(left + n % 30, Math.floor(n / 30)));
}

describe('TileFloor', () => {
  it('resolves only entering or edited stacks on a live pan and drops animations when a floor closes', () => {
    const world = new GameWorld(new GameProtocol());
    world.setDatIndex(types);
    const resolve = vi.spyOn(world, 'resolveTile');
    const live = (x: number): MapTile => ({ x, y: 8, z: 7, items: [{ id: 100 }], things: [], creatures: [] });
    const a = live(10), b = live(11), c = live(12);
    const animated = new Set<AnimatedSprite>();
    const floor = new TileFloor(types, () => Texture.WHITE, animated);
    floor.updateLive(world, [a, b], 0);
    const [leaving, retained] = animated;
    resolve.mockClear();
    floor.updateLive(world, [b, c], 1);
    expect(resolve.mock.calls).toEqual([[c]]);
    expect(leaving.sprite.destroyed).toBe(true);
    expect(animated.has(retained)).toBe(true);

    // A replacement packet with identical contents keeps the sprite.
    b.items = [{ id: 100 }];
    floor.updateLive(world, [b, c], 1);
    expect(animated.has(retained)).toBe(true);
    b.items = [{ id: 101 }];
    floor.updateLive(world, [b, c], 1);
    expect(retained.sprite.destroyed).toBe(true);
    floor.updateLive(world, [], 1);
    expect(animated.size).toBe(0);
    expect(floor.container.children).toHaveLength(0);
    floor.updateLive(world, [c], 2);
    expect(animated.size).toBe(1);
    floor.destroy();
  });

  it('counts a gap of one tile in the floor above as roof: a wall upstairs, a stairwell', () => {
    const at = (rows: string[]) => underRoof((x, y) => rows[y]?.[x] === '#');
    expect(at(['#.#'])(1, 0)).toBe(true);
    expect(at(['#', '.', '#'])(0, 1)).toBe(true);
    expect(at(['#..#'])(1, 0)).toBe(false);
    expect(at(['##.'])(2, 0)).toBe(false);
  });

  it('shades a kept tile once the floor above it is known', () => {
    let above = false;
    const floor = new TileFloor(types, () => Texture.EMPTY, undefined, undefined, () => above);
    floor.shadeRoofed(0xcccccc);
    floor.update([tile(0, 0)]);
    const drawn = floor.container.children[0];
    expect(drawn.tint).toBe(0xffffff);
    above = true;
    floor.update([tile(0, 0)]);
    expect(floor.container.children[0]).toBe(drawn);
    expect(drawn.tint).toBe(0xcccccc);
  });

  it('shades what lies under a roof, now and when the setting changes', () => {
    const floor = new TileFloor(types, () => Texture.WHITE, undefined, undefined, x => x === 10);
    const tints = () => floor.container.children.map(child => child.tint);
    floor.shadeRoofed(0xcccccc);
    floor.update([tile(10, 5), tile(11, 5)]);
    expect(tints()).toEqual([0xcccccc, 0xffffff]);
    floor.shadeRoofed(0xffffff);
    expect(tints()).toEqual([0xffffff, 0xffffff]);
    floor.destroy();
  });

  it('reports which tiles it draws, skipping covered ones', () => {
    const floor = new TileFloor(types, () => Texture.WHITE);
    floor.update([tile(10, 5), tile(11, 5)], new Set([tilePositionKey(11, 5)]));
    expect([floor.has(10, 5), floor.has(11, 5), floor.has(12, 5)]).toEqual([true, false, false]);
    floor.destroy();
  });

  it('paints a gliding creature above grass in both occupied columns', () => {
    const floor = new TileFloor(types, () => Texture.WHITE);
    floor.update([tile(100, 7), tile(101, 7)]);
    const eastGrass = floor.container.children[1];
    for (const x of [100.25, 100.75]) {
      expect(creatureDrawOrder(7, x)).toBeGreaterThan(eastGrass.zIndex);
    }
    floor.destroy();
  });

  it('reuses the overlapping sprites and animation frames when a 600-tile view pans', () => {
    const getTexture = vi.fn(() => Texture.WHITE);
    const animated = new Set<AnimatedSprite>();
    const floor = new TileFloor(types, getTexture, animated);
    floor.update(region(0));
    const [leaving, retained] = floor.container.children;
    const phases = [...animated][1];
    getTexture.mockClear();
    floor.update(region(1));
    expect(floor.container.children).toHaveLength(600);
    expect(leaving.destroyed).toBe(true);
    expect(floor.container.children).toContain(retained);
    // One phase-zero lookup + the two animation frames per new tile.
    expect(getTexture).toHaveBeenCalledTimes(20 * 3);
    expect(animated.size).toBe(600);
    expect(animated.has(phases)).toBe(true);
    floor.destroy();
    expect(animated.size).toBe(0);
  });

  it('seeds entering animations with the same phase as retained tiles', () => {
    const animated = new Set<AnimatedSprite>();
    const sparseTorch = { ...torch, frameGroup: { ...torch.frameGroup, animationPhases: 3, spriteIds: [1, 2, 0] } };
    const floor = new TileFloor(
      new Map([[100, sparseTorch]]), id => id === 1 ? Texture.WHITE : Texture.EMPTY, animated,
    );
    floor.update([tile(1, 1)], undefined, 1);
    const [retained] = animated;
    floor.update([tile(1, 1), tile(2, 1)], undefined, 2);
    expect(animated.has(retained)).toBe(true);
    expect([...animated].map(item => item.sprite.texture)).toEqual([Texture.EMPTY, Texture.EMPTY]);
    floor.destroy();
  });

  it('invalidates changed stacks, occluded tiles and tiles cleared by the server', () => {
    const animated = new Set<AnimatedSprite>();
    const floor = new TileFloor(types, () => Texture.WHITE, animated);
    floor.update([tile(1, 1, [100, 101]), tile(2, 1), tile(3, 1), tile(4, 1)]);
    const [changed, covered, cleared, retained] = floor.container.children;
    const view = [tile(1, 1, [101, 100]), tile(2, 1), tile(3, 1, []), tile(4, 1)];
    floor.update(view, new Set([tilePositionKey(2, 1)]));
    expect([changed, covered, cleared].every(c => c.destroyed)).toBe(true);
    expect(retained.destroyed).toBe(false);
    expect(animated.size).toBe(3);
    floor.update(view);
    expect(animated.size).toBe(4);
    floor.destroy();
  });

  it('inserts creatures between their own tile and its eastern neighbour as the viewport changes and leaves them caller-owned', () => {
    const floor = new TileFloor(types, () => Texture.WHITE);
    floor.update([tile(2, 1), tile(3, 2)]);
    const [north, south] = floor.container.children;
    const creature = new Container();
    creature.zIndex = creatureDrawOrder(1, 1);
    floor.container.addChild(creature);
    floor.update([tile(1, 1), tile(2, 1), tile(3, 2)]);
    floor.container.sortChildren();
    expect(floor.container.children.slice(1)).toEqual([creature, north, south]);
    creature.zIndex = creatureDrawOrder(2, 1);
    floor.container.sortChildren();
    expect(floor.container.children.at(-2)).toBe(creature);
    floor.destroy();
    expect(creature.destroyed).toBe(false);
    expect(creature.parent).toBeNull();
    creature.destroy();
  });
});

it.each([
  [DatAttr.Stackable, 1, 50, 8],
  [DatAttr.FluidContainer, 0, 13, 6],
  [DatAttr.Splash, 0, 9, 2],
])('updates retained sprites when the quantity or fluid changes (%i)', (attr, before, after, sprite) => {
  const thing: ThingType = { ...torch, attrs: new Map([[attr, true]]),
    frameGroup: { ...torch.frameGroup, animationPhases: 1, numPatternX: 4, numPatternY: 2,
      spriteIds: [1, 2, 3, 4, 5, 6, 7, 8] } };
  const getTexture = vi.fn(() => Texture.WHITE);
  const floor = new TileFloor(new Map([[100, thing]]), getTexture);
  const view = tile(0, 0);
  view.items[0].count = before;
  floor.update([view]);
  expect(getTexture).toHaveBeenCalledWith(1);
  getTexture.mockClear();
  view.items[0].count = after;
  floor.update([view]);
  expect(getTexture).toHaveBeenCalledWith(sprite);
  getTexture.mockClear();
  floor.update([view]);
  expect(getTexture).not.toHaveBeenCalled();
  floor.destroy();
});

it('keeps coordinate patterns for a splash with no decoded subtype', () => {
  const splash = { ...torch, attrs: new Map([[DatAttr.Splash, true]]),
    frameGroup: { ...torch.frameGroup, numPatternX: 4, numPatternY: 2, animationPhases: 1,
      spriteIds: [1, 2, 3, 4, 5, 6, 7, 8] } };
  const getTexture = vi.fn(() => Texture.WHITE);
  const floor = new TileFloor(new Map([[100, splash]]), getTexture);
  const view = tile(1, 1);
  floor.update([view]);
  expect(getTexture).toHaveBeenCalledWith(6);
  getTexture.mockClear();
  view.items[0].count = 0;
  floor.update([view]);
  expect(getTexture).toHaveBeenCalledWith(1);
  floor.destroy();
});

describe('what lies on the floor is painted under whoever stands near it (#851)', () => {
  const piece = (id: number, attrs: number[], width = 1, height = 1): ThingType => ({
    id, category: ThingCategory.Item, attrs: new Map(attrs.map(a => [a, true as const])),
    frameGroup: { width, height, exactSize: 32, layers: 1, numPatternX: 1, numPatternY: 1, numPatternZ: 1, animationPhases: 1,
      spriteIds: Array.from({ length: width * height }, (_, n) => id * 10 + n) },
  });
  const GRASS = 200, CARPET = 201, BLOOD = 202, BODY = 203, TABLE = 204, ROCK = 205, DOOR = 206;
  const things = new Map([
    [GRASS, piece(GRASS, [DatAttr.Ground])],
    [CARPET, piece(CARPET, [DatAttr.GroundBorder], 1, 2)],
    [BLOOD, piece(BLOOD, [DatAttr.OnBottom, DatAttr.Splash])],
    [BODY, piece(BODY, [DatAttr.LyingCorpse], 2, 2)],
    [TABLE, piece(TABLE, [])],
    [ROCK, piece(ROCK, [DatAttr.Ground, DatAttr.NotWalkable], 2, 2)],
    [DOOR, piece(DOOR, [DatAttr.OnTop], 2, 2)],
  ]);
  const textures = new Map<number, Texture>();
  const textureOf = (sprite: number) => textures.get(sprite) ?? textures.set(sprite, new Texture({ source: Texture.WHITE.source })).get(sprite)!;
  /** Paint position of each thing of the tiles: the layer's order, then its place inside the layer. */
  function painted(tiles: ResolvedTile[]) {
    const floor = new TileFloor(things, textureOf);
    floor.update(tiles);
    const at = (id: number) => {
      for (const layer of floor.container.children) {
        const place = layer.children.findIndex(child => (child as Sprite).texture === textureOf(id * 10));
        if (place >= 0) return { layer: layer.zIndex, place };
      }
      throw new Error('not painted: ' + id);
    };
    return { floor, at };
  }

  it('a carpet piece two tiles tall does not cover the creature on its upper tile', () => {
    const { floor, at } = painted([tile(10, 5, [GRASS]), tile(10, 6, [GRASS + 0, CARPET])]);
    // Before: the carpet came with the lower tile, after the creature above it.
    expect(at(CARPET).layer).toBeLessThan(creatureDrawOrder(5, 10));
    expect(at(CARPET).layer).toBeLessThan(creatureDrawOrder(6, 10));
    floor.destroy();
  });

  it('the floor keeps its own order: ground of the upper tile, ground of the lower tile, then the carpet', () => {
    const things2 = [tile(10, 5, [GRASS]), tile(10, 6, [BLOOD, CARPET])];
    const { floor, at } = painted(things2);
    expect(at(GRASS).layer).toBeLessThan(at(CARPET).layer);
    expect(at(BLOOD).layer).toBe(at(CARPET).layer);
    expect(at(BLOOD).place).toBeLessThan(at(CARPET).place);
    floor.destroy();
  });

  it('a big body lies under the creature on the tile above it, and over the blood under it', () => {
    const { floor, at } = painted([tile(10, 5, [GRASS]), tile(11, 6, [CARPET, BLOOD, BODY])]);
    expect(at(BODY).layer).toBeLessThan(creatureDrawOrder(5, 10));
    expect(at(BODY).layer).toBe(at(BLOOD).layer);
    expect(at(BLOOD).place).toBeLessThan(at(BODY).place);
    floor.destroy();
  });

  it('what stands on a tile keeps its place, and so does what lies on top of it', () => {
    const { floor, at } = painted([tile(10, 6, [GRASS, TABLE, BODY])]);
    expect(at(GRASS).layer).toBeLessThan(creatureDrawOrder(5, 10));
    // The table and the body on it are painted with their tile, in the same order as before.
    expect(at(TABLE).layer).toBe(creatureDrawOrder(6, 10) - 1);
    expect(at(BODY).layer).toBe(at(TABLE).layer);
    expect(at(TABLE).place).toBeLessThan(at(BODY).place);
    floor.destroy();
  });

  it('rock that rises still hides who stands behind it', () => {
    const { floor, at } = painted([tile(10, 5, [GRASS]), tile(10, 6, [ROCK, CARPET])]);
    expect(at(ROCK).layer).toBeGreaterThan(creatureDrawOrder(5, 10));
    expect(at(CARPET).layer).toBe(at(ROCK).layer);
    floor.destroy();
  });

  it('a door frame stays above the creature, and the body under it is still floor', () => {
    const { floor, at } = painted([tile(10, 6, [GRASS, DOOR, BODY])]);
    expect(at(DOOR).layer).toBe(creatureDrawOrder(6, 10) + 1);
    expect(at(BODY).layer).toBe(at(GRASS).layer);
    floor.destroy();
  });

  it('takes the floor of a tile away with the tile', () => {
    const { floor } = painted([tile(10, 6, [GRASS, TABLE])]);
    expect(floor.container.children).toHaveLength(2);
    const [ground] = floor.container.children;
    floor.update([]);
    expect(floor.container.children).toHaveLength(0);
    expect(ground.destroyed).toBe(true);
    floor.destroy();
  });
});
