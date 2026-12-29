// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { buildPlaceholderAssets } from '../../scripts/lib/placeholderAssets';
import { writeDat, type DatSpec } from '../../scripts/lib/assetWriter';
import { parseThings, ThingCategory, type ThingType } from '../lib/dat';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { openUseWithAim } from '../lib/gamepad/useWithAim';
import { drawPortrait } from '../lib/jamera/outfitBinding';
import { GameProtocol } from '../lib/net/8.6/GameProtocol';
import { CreatureSprites, drawCreatures } from '../lib/render/creatures';
import { TileFloor } from '../lib/render/tileFloor';
import { setItemAnimationFrame, spriteIndex, type AnimatedSprite } from '../lib/tileRenderer';
import { CELLS_PER_SHEET } from '../lib/webAssets/manifest';
import { diagnosticsText } from '../lib/diagnostics';
import { MISSING_SPRITE, missingTexture, ThingIndex } from '../lib/webAssets/placeholder';
import { SheetPriority, type LoadedSheet } from '../lib/webAssets/sheetStore';
import { createStreamingAtlas, type SceneView } from '../lib/webAssets/streamingAtlas';
import { PicturePages } from '../lib/render/picturePages';

// Generated drawings only. `cells` in the reader stand for a 2D canvas, which happy-dom lacks.

type Load = (sheet: number) => Promise<LoadedSheet>;
const image = (): ImageBitmap => ({ width: 512, height: 512, close: vi.fn() }) as unknown as ImageBitmap;

function setup(things: Uint8Array<ArrayBuffer>, sprites: Uint8Array[], over: { load?: Load; textures?: number; images?: number; poseBytes?: number } = {}) {
  const frames: Array<() => void> = [];
  const load = vi.fn<Load>(over.load ?? (async () => ({ image: image(), bytes: 1 })));
  const atlas = createStreamingAtlas({
    dat: parseThings(things.buffer), spriteCount: sprites.length, sheetCount: Math.ceil(sprites.length / CELLS_PER_SHEET),
    limits: { textures: over.textures ?? 50, images: over.images ?? 50, poseBytes: over.poseBytes ?? 1 << 24 },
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
  drawCreatures(world, atlas, new Map([[7, layer]]), new PicturePages(), plates, () => moving, now, null, 0, nodes);
  return layer.children.flatMap((node) => node.children).filter((child): child is Sprite => child instanceof Sprite);
}

const viewOf = (over: Partial<SceneView> = {}): SceneView => (
  { visit: () => {}, posesMissing: () => 0, texturesReady: () => {}, texturesGone: () => {}, posesReady: () => {}, ...over }
);

it('loads nothing before something needs it, then swaps the picture into the same texture', async () => {
  const { atlas, load, settle } = setup(things, sprites);
  const ready = vi.fn();
  const shown: Texture[] = [];
  atlas.stream.bindScene(viewOf({ visit: (use) => shown.forEach((t) => use(t, SheetPriority.Visible)), texturesReady: ready }));
  await settle();
  expect(load).not.toHaveBeenCalled();
  const texture = atlas.get(1)!;
  shown.push(texture);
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

it('keeps all four sampling edges inside the cell when the sheet arrives', async () => {
  const { atlas, settle } = setup(things, sprites);
  const texture = atlas.get(2)!;
  await settle();
  const { uvs, source } = texture;
  expect(source.width).toBe(512);
  expect(uvs.x0 * source.width).toBeGreaterThan(32);
  expect(Math.floor(uvs.x1 * source.width)).toBe(63);
  expect(uvs.y0 * source.height).toBeGreaterThan(0);
  expect(Math.floor(uvs.y2 * source.height)).toBe(31);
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

it('notes a missing picture once', () => {
  const index = new ThingIndex([], ThingCategory.Item);
  expect([index.get(53162), index.get(53162)].map(thing => thing?.frameGroup.spriteIds)).toEqual([[MISSING_SPRITE], [MISSING_SPRITE]]);
  expect(diagnosticsText().split('No picture for item 53162')).toHaveLength(2);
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
  // On the same page: another texture would make Pixi build the list of everything on screen again.
  expect(strides.every((texture) => texture.source === standing.source)).toBe(true);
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
    const { source, frame } = pose.texture, at = (frame.y * source.width + frame.x) * 4;
    return Array.from((source.resource as Uint8Array).subarray(at, at + 4));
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

it('tells the scene whenever a sheet is destroyed: its draw list may still name it', async () => {
  const cells = Array.from({ length: CELLS_PER_SHEET * 2 }, () => solid(1, 2, 3));
  const { atlas, settle } = setup(custom({ items: [{ groups: [{ spriteIds: [1] }] }] }), cells, { textures: 1 });
  const texturesGone = vi.fn();
  atlas.stream.bindScene(viewOf({ texturesGone }));
  const texture = atlas.get(1)!;
  await settle();
  const { source } = texture;
  expect(texturesGone).not.toHaveBeenCalled();
  atlas.get(CELLS_PER_SHEET + 1);
  await settle();
  expect(source.destroyed).toBe(true);
  expect(texturesGone).toHaveBeenCalledTimes(1);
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
  const { atlas, settle } = setup(things, sprites, { poseBytes: 1 << 20 });
  const look = (i: number) => ({ lookType: 8, head: i % 100, body: Math.floor(i / 100), legs: 0, feet: 0 });
  for (let i = 0; i < 300; i++) atlas.stream.pose(look(i), 2, 0, SheetPriority.Visible);
  await settle();
  expect(atlas.stream.stats.poseBytes).toBeLessThanOrEqual(1 << 20);
  expect(atlas.stream.stats.poses).toBeLessThan(300);
  // One that was let go is painted again when it is needed.
  expect(atlas.stream.pose(look(0), 2, 0, SheetPriority.Visible)).toBeNull();
  await settle();
  expect(atlas.stream.pose(look(0), 2, 0, SheetPriority.Visible)).toMatchObject({ texture: { destroyed: false } });
});

it('lets go of evicted textures: the shared empty source does not keep listening for them', async () => {
  const cells = Array.from({ length: CELLS_PER_SHEET * 4 }, () => solid(1, 2, 3));
  const { atlas, settle } = setup(custom({ items: [{ groups: [{ spriteIds: [1] }] }] }), cells, { textures: 1 });
  const before = Texture.EMPTY.source.listenerCount('resize');
  const textures = [0, 1, 2, 3].map((sheet) => sheet * CELLS_PER_SHEET + 1);
  for (let round = 0; round < 3; round++) for (const sprite of textures) {
    atlas.get(sprite);
    await settle();
  }
  expect(atlas.stream.stats.evictions).toBeGreaterThan(5);
  expect(Texture.EMPTY.source.listenerCount('resize')).toBe(before);
});

it('counts only what the scene lacks now, not a creature that has left', async () => {
  const never = () => new Promise<LoadedSheet>(() => {});
  const { atlas } = setup(things, sprites, { load: never });
  const nodes = new CreatureSprites();
  const tile = atlas.get(sprites.length + 1)!; // the placeholder: nothing to load
  atlas.stream.bindScene(viewOf({
    visit: (use) => { use(tile, SheetPriority.Visible); nodes.visitTextures((t) => use(t, SheetPriority.Visible)); },
    posesMissing: () => nodes.posesMissing(),
  }));
  draw(atlas, creature({}, { id: 2 }), nodes);
  atlas.stream.sceneDrawn();
  expect(atlas.stream.firstPicture()).toEqual({ ready: 0, needed: 1 });
  (world as unknown as { creatures: Map<number, WorldCreature> }).creatures.clear();
  drawCreatures(world, atlas, new Map([[7, new Container()]]), new PicturePages(), new Map(), () => false, 0, null, 0, nodes);
  atlas.stream.sceneDrawn();
  expect(atlas.stream.firstPicture()).toBeNull();
  expect(atlas.stream.stats.firstPictureMs).not.toBeNull();
});

it('completes the first picture of a new session that needs nothing new', async () => {
  const { atlas, settle } = setup(things, sprites);
  const texture = atlas.get(1)!;
  const shown: Texture[] = [texture];
  const view = viewOf({ visit: (use) => shown.forEach((t) => use(t, SheetPriority.Visible)) });
  atlas.stream.bindScene(view);
  await settle();
  // Logged in again, every sheet still on the GPU. An empty scene is no picture yet.
  shown.length = 0;
  const done = vi.fn();
  atlas.stream.onFirstPicture = done;
  atlas.stream.bindScene(view);
  atlas.stream.sceneDrawn();
  expect(atlas.stream.stats.firstPictureMs).toBeNull();
  shown.push(texture);
  atlas.stream.sceneDrawn();
  expect(done).toHaveBeenCalledTimes(1);
  expect(atlas.stream.stats.firstPictureMs).not.toBeNull();
});

it('shows the empty phases of an animation as nothing, and holds the picture while a phase loads', async () => {
  const animation = { async: false, startPhase: 0, loopCount: 0, durations: [[100, 100], [100, 100], [100, 100]] as Array<[number, number]> };
  const cells = Array.from({ length: CELLS_PER_SHEET + 1 }, () => solid(1, 2, 3));
  const second = CELLS_PER_SHEET + 1; // on another sheet
  let arrive = () => {};
  const { atlas, settle } = setup(custom({ items: [
    { groups: [{ phases: 3, animation, spriteIds: [0, 1, 0] }] },
    { groups: [{ phases: 3, animation, spriteIds: [1, second, 0] }] },
    { groups: [{ phases: 3, animation, spriteIds: [0, 0, 0] }] },
  ] }), cells, {
    load: (sheet) => sheet === 0 ? Promise.resolve({ image: image(), bytes: 1 })
      : new Promise((resolve) => { arrive = () => resolve({ image: image(), bytes: 1 }); }),
  });
  const animated = new Set<AnimatedSprite>();
  const floor = new TileFloor(atlas.datIndex, atlas.get, animated);
  floor.update([100, 101, 102].map((clientId, i) => ({ x: 100 + i, y: 100, z: 7, flags: 0, items: [{ clientId }] })));
  await settle();
  expect(animated.size).toBe(2);
  const [blink, two] = [...animated];
  const phases = (item: AnimatedSprite) => [0, 100, 200].map((now) => {
    setItemAnimationFrame(item, 0, now);
    return item.sprite.texture;
  });
  expect(phases(blink)).toEqual([Texture.EMPTY, atlas.get(1), Texture.EMPTY]);
  expect(phases(two)).toEqual([atlas.get(1), atlas.get(1), Texture.EMPTY]);
  arrive();
  await settle();
  expect(phases(two)[1]).toBe(atlas.get(second));
});

it('keeps only the latest portrait request for each destination until the sheet arrives', async () => {
  const { atlas, settle } = setup(things, sprites);
  const first = document.createElement('canvas'), second = document.createElement('canvas');
  const stale = vi.fn(), current = vi.fn(), other = vi.fn();
  const look = { lookType: 8, head: 0, body: 0, legs: 0, feet: 0 };
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, getImageData: () => ({ data: [1, 2, 3, 255] }), drawImage() {},
  } as never);
  try {
    for (let i = 0; i < 10; i++) drawPortrait(first, look, atlas, stale);
    drawPortrait(second, look, atlas, other);
    drawPortrait(first, look, atlas, current);
    expect(current).not.toHaveBeenCalled();
    await settle();
    expect(stale).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledOnce();
    expect(other).toHaveBeenCalledOnce();
  } finally { getContext.mockRestore(); }
});

it('updates the drop texture when the item arrives and when both canvases need restoring', async () => {
  const { atlas, settle } = setup(things, sprites);
  const root = new Container(), copy = vi.fn(), quantity = vi.fn();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { clearRect() {}, fillRect() {}, fillText: quantity,
      drawImage: (from: unknown) => copy(this, from) } as never;
  });
  const thumb = atlas.stream.thumbnail(100)!;
  const aim = openUseWithAim(root, world, {} as never, {
    drop: { thumb, amount: 25, label: 'Drop 25', done() {} },
    itemName: null, targetId: 0, facing: null, onClose() {},
    reach: () => ({ left: 3, right: 3, top: 2, bottom: 2 }),
  });
  try {
    const source = (root.children[0].children[1] as Sprite).texture.source;
    const update = vi.spyOn(source, 'update');
    for (let i = 0; i < 100; i++) atlas.stream.thumbnail(100);
    copy.mockClear();
    quantity.mockClear();
    await settle();
    expect(copy).toHaveBeenCalledWith(thumb, expect.any(HTMLCanvasElement));
    expect(copy).toHaveBeenCalledWith(source.resource, thumb);
    expect(quantity).toHaveBeenCalledExactlyOnceWith('25', 48, 87);
    expect(update).toHaveBeenCalledOnce();
    copy.mockClear();
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(copy.mock.calls.slice(-2)).toEqual([[thumb, expect.any(HTMLCanvasElement)], [source.resource, thumb]]);
    expect(quantity).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(2);
    aim.close();
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(quantity).toHaveBeenCalledTimes(2);
  } finally { aim.close(); getContext.mockRestore(); }
});

it('leaves a surviving thumbnail alone when the cache canvas fails and retries on the next request', async () => {
  const sheet = image();
  const { atlas, settle } = setup(things, sprites, { load: async () => ({ image: sheet, bytes: 1 }) });
  const drawImage = vi.fn();
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
  const first = document.body.appendChild(atlas.stream.thumbnail(100)!);
  try {
    await settle();
    drawImage.mockClear();
    context.mockReturnValueOnce({ drawImage } as never).mockReturnValueOnce(null);
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(drawImage).not.toHaveBeenCalled();
    atlas.stream.thumbnail(100);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[0][0]).toBe(sheet);
  } finally { first.remove(); context.mockRestore(); }
});

it('fills waiting item pictures without holding on to every canvas a pane threw away', async () => {
  const drawn: HTMLCanvasElement[] = [];
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, drawImage: () => { drawn.push(this); } } as never;
  });
  try {
    let arrive = () => {};
    const { atlas, settle } = setup(things, sprites, {
      load: () => new Promise((resolve) => { arrive = () => resolve({ image: image(), bytes: 1 }); }),
    });
    const first = atlas.stream.thumbnail(100)!;
    document.body.append(first);
    const redraws = Array.from({ length: 500 }, () => atlas.stream.thumbnail(100)!);
    await settle();
    document.dispatchEvent(new Event('webOSRelaunch'));
    document.dispatchEvent(new Event('webOSRelaunch'));
    arrive();
    await settle();
    expect(drawn.filter(canvas => canvas === first)).toHaveLength(1);
    expect(drawn).toContain(redraws[499]);
    expect(redraws.filter((canvas) => drawn.includes(canvas)).length).toBeLessThanOrEqual(64);

    // Loaded now: the next one is filled at once.
    const later = atlas.stream.thumbnail(100)!;
    expect(drawn.at(-1)).toBe(later);

    // Both the picture in the bag and the cached copy may be blank.
    drawn.length = 0;
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toBe(first);
    first.remove();
  } finally {
    getContext.mockRestore();
  }
});

it('says what the picture on screen was drawn from, and loads that ahead of the next visit (#847)', async () => {
  const first = setup(things, sprites);
  expect(first.atlas.stream.pictureNeed()).toBeNull(); // No scene, nothing to remember.
  const shown: Texture[] = [];
  first.atlas.stream.bindScene(viewOf({ visit: (use) => shown.forEach((t) => use(t, SheetPriority.Visible)) }));
  const nodes = new CreatureSprites();
  const me = creature({ head: 10 });
  shown.push(first.atlas.get(1)!, first.atlas.get(CELLS_PER_SHEET + 1)!);
  draw(first.atlas, me, nodes);
  await first.settle();
  shown.push(draw(first.atlas, me, nodes)[0].texture);
  // Something outside the view is not part of the picture.
  first.atlas.get(2 * CELLS_PER_SHEET + 1, SheetPriority.Likely);
  const need = first.atlas.stream.pictureNeed()!;
  expect(need.textures).toEqual([0, 1]);
  expect(need.set).toBe('');
  // What was remembered of another set of pictures is worth nothing here.
  expect(first.atlas.stream.preload({ ...need, set: 'older' })).toEqual({ ready: 0, needed: 0 });
  expect(need.images.length).toBeGreaterThan(0);

  // The next time the page is opened, before any scene exists.
  const next = setup(things, sprites);
  expect(next.atlas.stream.preload(need)).toEqual({ ready: 0, needed: need.textures.length + need.images.length });
  await next.settle();
  expect(next.atlas.stream.preload(need)).toEqual({ ready: need.textures.length + need.images.length, needed: need.textures.length + need.images.length });
  expect(next.upload).toHaveBeenCalledTimes(need.textures.length);
  const loads = next.load.mock.calls.length;

  // Then the scene: its picture is complete in the first frame, with nothing left to fetch.
  const done = vi.fn();
  next.atlas.stream.onFirstPicture = done;
  const there: Texture[] = [next.atlas.get(1)!, next.atlas.get(CELLS_PER_SHEET + 1)!];
  next.atlas.stream.bindScene(viewOf({ visit: (use) => there.forEach((t) => use(t, SheetPriority.Visible)) }));
  next.atlas.stream.sceneDrawn();
  expect(done).toHaveBeenCalledTimes(1);
  expect(next.load.mock.calls.filter(([sheet]) => need.textures.includes(sheet) || need.images.includes(sheet))).toHaveLength(loads);
  // The creature's picture is painted from sheets that are already in memory: one frame, no request.
  const again = new CreatureSprites();
  draw(next.atlas, me, again);
  await next.settle();
  expect(draw(next.atlas, me, again)).toHaveLength(1);
  expect(next.load.mock.calls.filter(([sheet]) => need.images.includes(sheet)).length).toBe(need.images.length);
});

it('preloads no more than memory holds, and ignores sheets this set does not have (#847)', async () => {
  const { atlas, load, settle } = setup(things, sprites, { textures: 2 });
  const progress = atlas.stream.preload({ set: '', textures: [0, 1, 2, 9999, -1], images: [1.5, 0] });
  expect(progress.needed).toBe(3);
  await settle();
  expect(atlas.stream.preload({ set: '', textures: [0, 1, 2, 9999, -1], images: [1.5, 0] })).toEqual({ ready: 3, needed: 3 });
  expect(load.mock.calls.map(([sheet]) => sheet).sort()).toEqual([0, 1]);
});

it('a remembered sheet that keeps failing does not hold the others in memory (#847)', async () => {
  const closed: number[] = [];
  const many = [...sprites, ...Array.from({ length: 4 * CELLS_PER_SHEET }, () => solid(1, 2, 3))];
  const { atlas, settle } = setup(things, many, {
    images: 2,
    load: async (sheet) => {
      if (sheet === 0) throw new Error('gone');
      return { image: { width: 512, height: 512, close: () => closed.push(sheet) } as unknown as ImageBitmap, bytes: 1 };
    },
  });
  const need = (...images: number[]) => ({ set: '', textures: [], images });
  expect(atlas.stream.preload(need(0, 1))).toEqual({ ready: 0, needed: 2 });
  await settle();
  // Sheet 0 never comes. Sheet 1 came, and goes when memory is needed for the next ones.
  expect(atlas.stream.preload(need(0, 1)).ready).toBe(1);
  atlas.stream.preload(need(2, 3));
  await settle();
  expect(closed).toEqual([1]);
});
