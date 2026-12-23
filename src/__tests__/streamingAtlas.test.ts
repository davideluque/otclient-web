// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { buildPlaceholderAssets } from '../../scripts/lib/placeholderAssets';
import { writeDat, type DatSpec } from '../../scripts/lib/assetWriter';
import { parseThings, type ThingType } from '../lib/dat';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/8.6/GameProtocol';
import { CreatureSprites, drawCreatures } from '../lib/render/creatures';
import { TileFloor } from '../lib/render/tileFloor';
import { spriteIndex } from '../lib/tileRenderer';
import { CELLS_PER_SHEET } from '../lib/webAssets/manifest';
import { missingTexture } from '../lib/webAssets/placeholder';
import { SheetPriority, type LoadedSheet } from '../lib/webAssets/sheetStore';
import { createStreamingAtlas, type SceneView } from '../lib/webAssets/streamingAtlas';

// Generated drawings only. `cells` in the reader stand for a 2D canvas, which happy-dom lacks.

type Load = (sheet: number) => Promise<LoadedSheet>;
const image = (): ImageBitmap => ({ width: 512, height: 512, close: vi.fn() }) as unknown as ImageBitmap;

function setup(things: Uint8Array<ArrayBuffer>, sprites: Uint8Array[], over: { load?: Load; textures?: number; poseBytes?: number } = {}) {
  const frames: Array<() => void> = [];
  const load = vi.fn<Load>(over.load ?? (async () => ({ image: image(), bytes: 1 })));
  const atlas = createStreamingAtlas({
    dat: parseThings(things.buffer), spriteCount: sprites.length, sheetCount: Math.ceil(sprites.length / CELLS_PER_SHEET),
    limits: { textures: over.textures ?? 50, images: 50, poseBytes: over.poseBytes ?? 1 << 24 },
    load, nextFrame: (run) => frames.push(run),
    readCells: (cells, width, height) => {
      const out = new Uint8Array(width * height * 4);
      for (const { sprite, x, y } of cells) for (let row = 0; row < 32; row++) {
        out.set(sprites[sprite - 1].subarray(row * 128, row * 128 + 128), ((y + row) * width + x) * 4);
      }
      return out;
    },
  });
  const upload = vi.fn();
  atlas.stream.startUploads(upload);
  /** Let requests finish and frames run until nothing is left to do. */
  const settle = async () => {
    for (let i = 0; i < 200; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (frames.length === 0) break;
      frames.splice(0).forEach((run) => run());
    }
  };
  return { atlas, load, upload, settle };
}

const { things, sprites } = buildPlaceholderAssets();
const solid = (r: number, g: number, b: number, a = 255) => {
  const cell = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < cell.length; i += 4) cell.set([r, g, b, a], i);
  return cell;
};
const custom = (spec: DatSpec) => writeDat({ ...spec, web: true });

let world: GameWorld;
beforeEach(() => {
  world = new GameWorld(new GameProtocol());
  Object.assign(world, { playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7 });
});

function creature(outfit: Partial<WorldCreature['outfit']>, over: Partial<WorldCreature> = {}): WorldCreature {
  return {
    id: 1, name: 'A', x: 100, y: 100, z: 7, direction: 2, health: 100, speed: 220, lightLevel: 0, lightColor: 0,
    outfit: { lookType: 8, head: 0, body: 0, legs: 0, feet: 0, ...outfit }, ...over,
  };
}

function draw(atlas: ReturnType<typeof setup>['atlas'], c: WorldCreature, nodes = new CreatureSprites(), moving = false, now = 0) {
  (world as unknown as { creatures: Map<number, WorldCreature> }).creatures.set(c.id, c);
  const layer = new Container();
  const plates = new Map();
  plates.set(c.id, { container: new Container(), update: () => {}, destroy: () => {} });
  drawCreatures(world, atlas, new Map([[7, layer]]), new Map(), plates, () => moving, now, null, 0, nodes);
  return layer.children.flatMap((node) => node.children).filter((child): child is Sprite => child instanceof Sprite);
}

const viewOf = (over: Partial<SceneView> = {}): SceneView => (
  { visit: () => {}, texturesReady: () => {}, posesReady: () => {}, ...over }
);

it('loads nothing before something needs it, then swaps the picture into the same texture', async () => {
  const { atlas, load, settle } = setup(things, sprites);
  const ready = vi.fn();
  atlas.stream.bindScene(viewOf({ texturesReady: ready }));
  await settle();
  expect(load).not.toHaveBeenCalled();
  const texture = atlas.get(1)!;
  expect(texture.source).toBe(Texture.EMPTY.source);
  expect(texture.frame.width).toBe(32);
  await settle();
  // The first sheet, once; common effects follow when the picture is complete.
  expect(load.mock.calls[0]).toEqual([0]);
  expect(load.mock.calls.filter(([sheet]) => sheet === 0)).toHaveLength(1);
  expect(atlas.get(1)).toBe(texture);
  expect(texture.source.width).toBe(512);
  expect([...ready.mock.calls[0][0] as Set<Texture>]).toContain(texture);
  expect(atlas.stream.stats.firstPictureMs).not.toBeNull();
});

it('a tile draws nothing while loading, then its picture, without being rebuilt', async () => {
  const { atlas, settle } = setup(things, sprites);
  const floor = new TileFloor(atlas.datIndex, atlas.get);
  atlas.stream.bindScene(viewOf({ texturesReady: (textures) => floor.refreshTextures(textures) }));
  floor.update([{ x: 100, y: 100, z: 7, flags: 0, items: [{ clientId: 100 }] }]);
  const [sprite] = floor.container.children[0].children as Sprite[];
  const redrawn = vi.spyOn(sprite as unknown as { onViewUpdate: () => void }, 'onViewUpdate');
  expect(sprite.texture.source).toBe(Texture.EMPTY.source);
  expect(sprite.texture).not.toBe(missingTexture());
  await settle();
  expect(redrawn).toHaveBeenCalled();
  expect(sprite.texture.source.width).toBe(512);
  expect(floor.container.children[0].children[0]).toBe(sprite);
});

it('an unknown item, outfit, effect or missile shows the placeholder and never throws', () => {
  const { atlas, load } = setup(things, sprites);
  for (const index of [atlas.datIndex, atlas.effectIndex, atlas.missileIndex, atlas.creatureIndex]) {
    const thing = index.get(0xffff) as ThingType;
    expect(index.has(0xffff)).toBe(false);
    expect(atlas.get(thing.frameGroup.spriteIds[spriteIndex(thing.frameGroup, 0, 0, 0, 0, 0, 0)])).toBe(missingTexture());
    expect(index.get(0)).toBeUndefined();
  }
  const floor = new TileFloor(atlas.datIndex, atlas.get);
  floor.update([{ x: 100, y: 100, z: 7, flags: 0, items: [{ clientId: 60000, count: 3 }] }]);
  expect((floor.container.children[0].children[0] as Sprite).texture).toBe(missingTexture());
  expect(draw(atlas, creature({ lookType: 60000 })).map((s) => s.texture)).toEqual([missingTexture()]);
  expect(draw(atlas, creature({ lookType: 0, lookTypeEx: 60000 })).map((s) => s.texture)).toEqual([missingTexture()]);
  expect(atlas.get(sprites.length + 1)).toBe(missingTexture());
  expect(atlas.get(0)).toBeNull();
  expect(load).not.toHaveBeenCalled();
});

it('a creature is one sprite, keeps its last pose while the next one loads, and walks', async () => {
  const { atlas, settle } = setup(things, sprites);
  const posesReady = vi.fn();
  atlas.stream.bindScene(viewOf({ posesReady }));
  const nodes = new CreatureSprites();
  const c = creature({ head: 10, addons: 3 });
  expect(draw(atlas, c, nodes)).toEqual([]);
  await settle();
  expect(posesReady).toHaveBeenCalled();
  const [body] = draw(atlas, c, nodes);
  const standing = body.texture;
  expect(standing.width).toBe(32);
  // Another outfit colour has to be drawn first; the creature must not borrow the old look.
  const other = creature({ head: 90 });
  expect(draw(atlas, other, nodes)).toEqual([]);
  await settle();
  expect(draw(atlas, other, nodes)).toHaveLength(1);
  // Its own strides were prepared along with the standing pose.
  const strides = [0, 200, 400].map((now) => draw(atlas, c, nodes, true, now)[0]?.texture);
  expect(strides.every((texture) => texture && texture !== standing)).toBe(true);
});

it('paints mount, outfit, chosen addons and colours in that order, with real transparency', async () => {
  // Sprites: 1 body, 2 body mask (head marker), 3 addon 1, 4 addon 2 (half clear), 5 mount, 6 mounted body.
  const cells = [solid(200, 100, 50), solid(255, 255, 0), solid(0, 0, 0, 0), solid(0, 0, 255, 128), solid(9, 9, 9), solid(0, 0, 0, 0)];
  const outfit = {
    groups: [{ layers: 2, patternY: 3, patternZ: 2, spriteIds: [1, 2, 3, 0, 4, 0, 6, 0, 0, 0, 0, 0] }],
  };
  const { atlas, settle } = setup(custom({ items: [{ groups: [{ spriteIds: [1] }] }], creatures: [outfit, { groups: [{ spriteIds: [5] }] }] }), cells);
  const pixel = async (over: { addons?: number; mount?: number; head?: number }) => {
    const look = { lookType: 1, head: 0, body: 0, legs: 0, feet: 0, ...over };
    atlas.stream.pose(look, 2, 0, SheetPriority.Visible);
    await settle();
    const pose = atlas.stream.pose(look, 2, 0, SheetPriority.Visible);
    if (!pose || pose === 'empty') throw new Error('no pose');
    expect(pose.texture.source.alphaMode).toBe('premultiply-alpha-on-upload');
    return Array.from((pose.texture.source.resource as Uint8Array).subarray(0, 4));
  };
  // Head colour 0 is white, so the base shows as drawn.
  expect(await pixel({})).toEqual([200, 100, 50, 255]);
  expect(await pixel({ addons: 1 })).toEqual([200, 100, 50, 255]);
  expect(await pixel({ addons: 2 })).toEqual([100, 50, 153, 255]);
  expect((await pixel({ head: 94 }))).not.toEqual([200, 100, 50, 255]);
  // Mounted: the rider's own pattern (clear here) over the mount.
  expect(await pixel({ mount: 2 })).toEqual([9, 9, 9, 255]);
});

it('keeps what the scene shows when memory is full, and drops the rest', async () => {
  const cells = Array.from({ length: CELLS_PER_SHEET * 6 }, () => solid(1, 2, 3));
  const { atlas, settle } = setup(custom({ items: [{ groups: [{ spriteIds: [1] }] }] }), cells, { textures: 3 });
  const first = atlas.get(1)!;
  atlas.stream.bindScene(viewOf({ visit: (use) => use(first, SheetPriority.Visible) }));
  await settle();
  for (let sheet = 1; sheet < 6; sheet++) {
    atlas.get(sheet * CELLS_PER_SHEET + 1);
    await settle();
  }
  expect(atlas.stream.stats.evictions).toBeGreaterThan(0);
  expect(atlas.stream.stats.texturesResident).toBeLessThanOrEqual(3);
  expect(first.source.width).toBe(512);
  expect(atlas.get(1)).toBe(first);
});

it('loads the scene again after the GPU lost it', async () => {
  const { atlas, load, settle } = setup(things, sprites);
  const texture = atlas.get(1)!;
  atlas.stream.bindScene(viewOf({ visit: (use) => use(texture, SheetPriority.Visible) }));
  await settle();
  atlas.stream.contextRestored();
  expect(texture.source).toBe(Texture.EMPTY.source);
  await settle();
  expect(load.mock.calls.filter(([sheet]) => sheet === 0)).toHaveLength(2);
  expect(texture.source.width).toBe(512);
});

it('bounds the memory of creature pictures', async () => {
  const { atlas, settle } = setup(things, sprites, { poseBytes: 20 * 32 * 32 * 4 });
  for (let head = 0; head < 60; head++) {
    atlas.stream.pose({ lookType: 8, head, body: 0, legs: 0, feet: 0 }, 2, 0, SheetPriority.Visible);
    await settle();
  }
  expect(atlas.stream.stats.poseBytes).toBeLessThanOrEqual(20 * 32 * 32 * 4);
});
