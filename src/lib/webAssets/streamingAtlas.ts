// The sprite atlas of an `otc-web-1` asset set: same lookups as the classic
// one, but its sheets load when something needs them.
//
// A sprite's Texture exists from the first request and is transparent until
// its sheet is on the GPU. Then the same object points at the sheet, and the
// renderer only has to touch the sprites that show it.

import { ImageSource, Rectangle, Texture, type TextureSource } from 'pixi.js';
import { recordFailure } from '../diagnostics';
import { ThingCategory, type DatFile } from '../dat';
import { thumbnailPainted } from '../itemThumbnail';
import { pageReturns, redrawOnReturn } from '../pageBack';
import { itemPattern } from '../itemPattern';
import type { SpriteAtlas } from '../spriteAtlas';
import { PicturePages } from '../render/picturePages';
import { AtlasCellTexture, spriteIndex } from '../tileRenderer';
import {
  lookKey, paintPose, planPose, walkStepCount, WALK_STEP_MS,
  type CellReader, type CreatureLook, type PosePlan, type PoseStep,
} from './creaturePoses';
import { CELLS_PER_SHEET, SHEET_CELL, SHEET_COLUMNS, SHEET_SIZE } from './manifest';
import { missingPixels, MISSING_SPRITE, missingTexture, ThingIndex } from './placeholder';
import {
  SheetPriority, SheetStore, type LoadedSheet, type SheetLimits,
} from './sheetStore';

/** What the renderer tells the atlas about the scene. */
export interface SceneView {
  /** Report every texture the scene refers to, with how urgent it is. */
  visit(use: (texture: Texture, priority: SheetPriority) => void): void;
  /** How many creatures in the scene are waiting for a picture. */
  posesMissing(): number;
  /** These textures have just got their picture. */
  texturesReady(textures: ReadonlySet<Texture>): void;
  /**
   * A sheet was destroyed. The next frame needs a new draw list: Pixi binds
   * every texture the old one names, also those no sprite shows any more, and
   * fails on a destroyed one.
   */
  texturesGone(): void;
  /** A creature picture that was missing can be drawn now. */
  posesReady(): void;
}

export interface CreaturePose {
  texture: Texture;
  /** Pixels to move the picture up and left of the creature's tile. */
  displacement: { x: number; y: number };
}

export interface StreamStats {
  sheetsLoaded: number;
  sheetsKnown: number;
  bytes: number;
  failures: number;
  texturesResident: number;
  texturesPeak: number;
  imagesResident: number;
  poses: number;
  poseBytes: number;
  evictions: number;
  /** From the first request of a session's picture until nothing on screen was missing. */
  firstPictureMs: number | null;
}

/** The parts of an atlas only a streamed set has. */
/**
 * The sheets a picture was drawn from: on the GPU for tiles, decoded in memory for coloured
 * creatures. Sheet numbers mean something only within the set of pictures they come from.
 */
export interface PictureNeed { set: string; textures: number[]; images: number[] }

export interface SpriteStream {
  readonly walkStepMs: number;
  /** The renderer is ready: `upload` puts a texture source on the GPU now. */
  startUploads(upload: (source: TextureSource) => void): void;
  /** The GPU context was lost and is back, empty. */
  contextRestored(): void;
  /** Connect a scene. Its first complete picture is timed from here. */
  bindScene(view: SceneView): () => void;
  /** Tiles or creatures were drawn: the first picture may be complete, even without loading anything. */
  sceneDrawn(): void;
  /** The painted region moved: reorder what is still waiting. */
  viewMoved(): void;
  /** Null while loading (`posesReady` follows) and for a creature with no picture. */
  pose(look: CreatureLook, direction: number, step: PoseStep, priority: SheetPriority): CreaturePose | null | 'empty';
  /** Get a creature's other poses ready: this direction's stride, or all directions. */
  preparePoses(look: CreatureLook, directions: readonly number[]): void;
  walkStepAt(lookType: number, now: number): PoseStep;
  /** A canvas with the item's picture, filled in now or as soon as it has loaded. */
  thumbnail(clientId: number, subType?: number): HTMLCanvasElement | null;
  /** Paint a creature on a canvas, now or as soon as it has loaded. The newest call wins. */
  paintCreature(canvas: HTMLCanvasElement, look: CreatureLook, direction: number, painted?: () => void): boolean;
  /** How much of the session's first picture is there; null once it is complete. */
  firstPicture(): { ready: number; needed: number } | null;
  /** What the picture on screen now was drawn from, to remember for the next visit. Null without a scene. */
  pictureNeed(): PictureNeed | null;
  /**
   * Load a remembered picture's sheets before its scene exists, so that the scene is complete in
   * its first frame. Says how far that is; call it again to follow. Never more than memory holds.
   */
  preload(need: PictureNeed): { ready: number; needed: number };
  onFirstPicture: ((ms: number) => void) | null;
  readonly stats: StreamStats;
}

export interface StreamingAtlasOptions {
  dat: DatFile;
  spriteCount: number;
  sheetCount: number;
  /** Names this set of pictures: what was remembered of another set is not loaded. */
  setId?: string;
  limits: SheetLimits;
  load: (sheet: number) => Promise<LoadedSheet>;
  /** Replaced in tests, which have no canvas. */
  readCells?: CellReader;
  nextFrame?: (callback: () => void) => void;
  now?: () => number;
}

/** Effects and missiles fights start with, fetched once the first picture is complete. */
const COMMON_EFFECTS = 20;
const COMMON_MISSILES = 16;
/** Item pictures kept for panes that redraw on every packet. */
const MAX_THUMBNAILS = 512;
/** Canvases of one item that wait for its picture; more only while they are in the page. */
const MAX_WAITING_THUMBNAILS = 64;

const sheetOf = (sprite: number): number => Math.floor((sprite - 1) / CELLS_PER_SHEET);
const cellX = (sprite: number): number => ((sprite - 1) % SHEET_COLUMNS) * SHEET_CELL;
const cellY = (sprite: number): number => (Math.floor((sprite - 1) / SHEET_COLUMNS) % (CELLS_PER_SHEET / SHEET_COLUMNS)) * SHEET_CELL;

/** One sprite's view of its sheet, or of nothing while that is not on the GPU. */
class SheetTexture extends AtlasCellTexture {
  readonly sprite: number;
  readonly sheet: number;
  constructor(sprite: number) {
    super({ source: Texture.EMPTY.source, frame: new Rectangle(cellX(sprite), cellY(sprite), SHEET_CELL, SHEET_CELL) });
    this.sprite = sprite;
    this.sheet = sheetOf(sprite);
    this.forgetEmpty();
  }

  show(source: TextureSource): void {
    this.source = source;
    this.forgetEmpty();
    this.updateUvs();
  }

  /**
   * A texture listens to its source for a resize. The empty source is never
   * resized and lives forever, and so would every texture it knows.
   */
  private forgetEmpty(): void {
    Texture.EMPTY.source.off('resize', this.update, this);
  }
}

interface StoredPose extends CreaturePose { sheets: readonly number[] }

export function createStreamingAtlas(options: StreamingAtlasOptions): SpriteAtlas & { stream: SpriteStream } {
  const { dat, spriteCount, limits } = options;
  const now = options.now ?? (() => performance.now());
  const datIndex = new ThingIndex(dat.items, ThingCategory.Item);
  const creatureIndex = new ThingIndex(dat.creatures, ThingCategory.Creature);
  const effectIndex = new ThingIndex(dat.effects, ThingCategory.Effect);
  const missileIndex = new ThingIndex(dat.missiles, ThingCategory.Missile);

  const sources = new Map<number, TextureSource>();
  /** Textures handed out, by sheet and then by sprite. */
  const textures = new Map<number, Map<number, SheetTexture>>();
  const poses = new Map<string, StoredPose | 'empty'>();
  const posePictures = new PicturePages(limits.poseBytes, () => used().textures, (key) => poses.delete(key), () => view?.texturesGone());
  const posesWanted = new Map<string, SheetPriority>();
  let posesArrived = false;
  let cachedAt = pageReturns;
  const thumbnails = new Map<string, HTMLCanvasElement>();
  const thumbnailsWaiting = new Map<string, { destinations: Set<HTMLCanvasElement>; pruneAt: number }>();
  let view: SceneView | null = null;
  let gpuUpload: ((source: TextureSource) => void) | null = null;

  let pictureStartedAt: number | null = null;
  let pictureNeeded = 0;
  let firstPictureMs: number | null = null;
  let commonRequested = false;
  /** Images asked for ahead of a scene that have not come yet. */
  const preloading = new Set<number>();

  const used = (): { sheets: Set<number>; textures: Set<Texture> } => {
    const seen = { sheets: new Set<number>(), textures: new Set<Texture>() };
    view?.visit((texture) => {
      seen.textures.add(texture);
      if (texture instanceof SheetTexture) seen.sheets.add(texture.sheet);
    });
    return seen;
  };

  const store = new SheetStore({
    count: options.sheetCount,
    limits,
    now: options.now,
    nextFrame: options.nextFrame,
    load: options.load,
    upload: (sheet, image) => {
      const source = new ImageSource({
        resource: image, width: SHEET_SIZE, height: SHEET_SIZE,
        // Bitmaps are decoded premultiplied and WebGL leaves them alone; an <img> is premultiplied here.
        alphaMode: 'premultiply-alpha-on-upload', scaleMode: 'nearest',
      });
      // Pixi would drop a texture unused for a minute and upload it again from
      // the image, which is closed by then. The store decides instead.
      source.autoGarbageCollect = false;
      gpuUpload?.(source);
      sources.set(sheet, source);
      textures.get(sheet)?.forEach((texture) => texture.show(source));
    },
    release: (sheet) => {
      textures.get(sheet)?.forEach((texture) => texture.show(Texture.EMPTY.source));
      textures.delete(sheet);
      sources.get(sheet)?.destroy();
      view?.texturesGone();
      sources.delete(sheet);
    },
    inUse: () => used().sheets,
    onTextures: (sheets) => {
      if (!view) return;
      const ready = new Set<Texture>();
      for (const sheet of sheets) textures.get(sheet)?.forEach((texture) => ready.add(texture));
      view.texturesReady(ready);
      checkFirstPicture();
    },
    starting: () => firstPictureMs === null,
    onJobs: () => {
      posePictures.upload();
      if (posesArrived) {
        posesArrived = false;
        view?.posesReady();
      }
      checkFirstPicture();
    },
    onStuck: () => recordFailure('Sprite sheet failed to load'),
  });
  const isMissing = (sprite: number): boolean => sprite > spriteCount;

  function drawCell(context: CanvasRenderingContext2D, sprite: number, x: number, y: number): void {
    if (isMissing(sprite)) {
      const picture = context.createImageData(SHEET_CELL, SHEET_CELL);
      picture.data.set(missingPixels());
      context.putImageData(picture, x, y);
      return;
    }
    const sheet = store.image(sheetOf(sprite));
    if (sheet) context.drawImage(sheet, cellX(sprite), cellY(sprite), SHEET_CELL, SHEET_CELL, x, y, SHEET_CELL, SHEET_CELL);
  }

  let scratch: CanvasRenderingContext2D | null = null;
  /** Reads cells through one small canvas, which browsers keep in main memory. */
  const readCells: CellReader = options.readCells ?? ((cells, width, height) => {
    scratch ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!scratch) return new Uint8Array(width * height * 4);
    // Setting the size also clears the canvas.
    scratch.canvas.width = width;
    scratch.canvas.height = height;
    for (const { sprite, x, y } of cells) drawCell(scratch, sprite, x, y);
    return new Uint8Array(scratch.getImageData(0, 0, width, height).data.buffer);
  });

  function get(sprite: number, priority: SheetPriority = SheetPriority.Visible): Texture | null {
    if (!(sprite > 0)) return null;
    if (isMissing(sprite)) return missingTexture();
    const sheet = sheetOf(sprite);
    if (!store.isOnGpu(sheet) && priority <= SheetPriority.OtherFloor) notePictureRequest();
    store.wantTexture(sheet, priority);
    let known = textures.get(sheet);
    if (!known) textures.set(sheet, known = new Map());
    let texture = known.get(sprite);
    if (!texture) {
      texture = new SheetTexture(sprite);
      const source = sources.get(sheet);
      if (source) texture.show(source);
      known.set(sprite, texture);
    }
    return texture;
  }

  function notePictureRequest(): void {
    if (view && firstPictureMs === null) pictureStartedAt ??= now();
  }

  /** Sheets and creature pictures the scene on screen lacks now. Null before it shows anything. */
  function pictureOutstanding(): number | null {
    if (!view) return null;
    let drawn = false;
    const missing = new Set<number>();
    view.visit((texture, priority) => {
      if (priority > SheetPriority.OtherFloor) return;
      drawn = true;
      if (texture instanceof SheetTexture && !store.isOnGpu(texture.sheet)) missing.add(texture.sheet);
    });
    const count = missing.size + view.posesMissing();
    return drawn || count > 0 ? count : null;
  }

  function checkFirstPicture(): void {
    if (firstPictureMs !== null || pictureOutstanding() !== 0) return;
    // After a reconnect everything can be there already, and nothing was requested.
    pictureStartedAt ??= now();
    firstPictureMs = now() - pictureStartedAt;
    stream.onFirstPicture?.(firstPictureMs);
    if (commonRequested) return;
    commonRequested = true;
    const common = [...dat.effects.slice(0, COMMON_EFFECTS), ...dat.missiles.slice(0, COMMON_MISSILES)];
    for (const sheet of sheetsOf(common.flatMap((thing) => thing.frameGroup.spriteIds))) {
      store.wantTexture(sheet, SheetPriority.Likely);
    }
  }

  function sheetsOf(sprites: Iterable<number>): Set<number> {
    const sheets = new Set<number>();
    for (const sprite of sprites) if (sprite > 0 && !isMissing(sprite)) sheets.add(sheetOf(sprite));
    return sheets;
  }

  function storePose(key: string, plan: PosePlan, look: CreatureLook): void {
    const texture = posePictures.add(key, paintPose(plan, look, readCells), plan.width, plan.height);
    poses.set(key, { texture, displacement: plan.displacement, sheets: [...sheetsOf(plan.sprites)] });
  }

  const poseKey = (look: CreatureLook, direction: number, step: PoseStep) => `${lookKey(look)}:${direction}:${step}`;

  function requestPose(key: string, look: CreatureLook, direction: number, step: PoseStep, priority: SheetPriority): void {
    const wanted = posesWanted.get(key);
    if (wanted !== undefined && wanted <= priority) return;
    const plan = planPose(look, direction, step, creatureIndex);
    if (!plan || plan.sprites.length === 0) {
      poses.set(key, 'empty');
      return;
    }
    posesWanted.set(key, priority);
    if (priority <= SheetPriority.OtherFloor) notePictureRequest();
    store.withImages(sheetsOf(plan.sprites), priority, () => store.addJob(priority, () => {
      // Asked for twice, at different priorities.
      if (poses.has(key)) return;
      // The sheets can have been let go between arriving and this frame.
      let there = true;
      sheetsOf(plan.sprites).forEach((sheet) => { there &&= store.image(sheet) !== null; });
      const urgency = posesWanted.get(key) ?? priority;
      posesWanted.delete(key);
      if (!there) return requestPose(key, look, direction, step, urgency);
      storePose(key, plan, look);
      posesArrived ||= urgency <= SheetPriority.OtherFloor;
    }));
  }

  function pose(look: CreatureLook, direction: number, step: PoseStep, priority: SheetPriority): CreaturePose | null | 'empty' {
    if (creatureIndex.get(look.lookType)?.frameGroup.spriteIds[0] === MISSING_SPRITE) {
      return { texture: missingTexture(), displacement: { x: 0, y: 0 } };
    }
    const key = poseKey(look, direction, step);
    const known = poses.get(key);
    if (known) {
      posePictures.get(key); // Used now: it goes last.
      return known;
    }
    requestPose(key, look, direction, step, priority);
    return poses.get(key) ?? null;
  }

  function thumbnail(clientId: number, subType = 0, target?: HTMLCanvasElement): HTMLCanvasElement | null {
    const thing = datIndex.get(clientId);
    if (!thing) return null;
    const { frameGroup: group } = thing;
    const pattern = itemPattern(thing, subType) ?? 0;
    if (cachedAt !== pageReturns) {
      thumbnails.clear();
      cachedAt = pageReturns;
    }
    const canvas = target ?? document.createElement('canvas');
    if (!target) {
      canvas.width = group.width * SHEET_CELL;
      canvas.height = group.height * SHEET_CELL;
      redrawOnReturn(canvas, () => thumbnail(clientId, subType, canvas));
    }
    const context = canvas.getContext('2d');
    if (!context) return null;
    // Keep the old picture until the sheet is ready, then replace even transparent pixels.
    if (target) context.globalCompositeOperation = 'copy';
    const key = `${clientId}:${pattern}`;
    const cached = thumbnails.get(key);
    if (cached) {
      context.drawImage(cached, 0, 0);
      thumbnailPainted.get(canvas)?.();
      return canvas;
    }
    const waiting = thumbnailsWaiting.get(key);
    if (waiting) {
      const { destinations } = waiting;
      destinations.add(canvas);
      // Panes replace their canvases on every packet. Keep the newest ones until they can be attached.
      if (destinations.size > waiting.pruneAt) {
        let older = destinations.size - MAX_WAITING_THUMBNAILS / 2;
        for (const dest of destinations) {
          if (!older--) break;
          if (!dest.isConnected && !thumbnailPainted.has(dest)) destinations.delete(dest);
        }
        waiting.pruneAt = Math.max(MAX_WAITING_THUMBNAILS, destinations.size * 2);
      }
      return canvas;
    }
    const patX = pattern % group.numPatternX;
    const patY = Math.floor(pattern / group.numPatternX) % group.numPatternY;
    const cells: Array<{ sprite: number; x: number; y: number }> = [];
    for (let h = group.height - 1; h >= 0; h--) for (let w = group.width - 1; w >= 0; w--) {
      for (let layer = 0; layer < group.layers; layer++) {
        const id = group.spriteIds[spriteIndex(group, 0, patX, patY, layer, h, w)];
        if (!id) continue;
        cells.push({
          sprite: id, x: (group.width - 1 - w) * SHEET_CELL, y: (group.height - 1 - h) * SHEET_CELL,
        });
      }
    }
    if (cells.length === 0) return null;
    const destinations = new Set([canvas]);
    thumbnailsWaiting.set(key, { destinations, pruneAt: MAX_WAITING_THUMBNAILS });
    store.withImages(sheetsOf(cells.map((cell) => cell.sprite)), SheetPriority.Ahead, () => {
      thumbnailsWaiting.delete(key);
      // Panes put the canvas they get into the page, so keep a copy.
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const picture = copy.getContext('2d');
      if (!picture) return;
      for (const { sprite, x, y } of cells) drawCell(picture, sprite, x, y);
      thumbnails.set(key, copy);
      if (thumbnails.size > MAX_THUMBNAILS) thumbnails.delete(thumbnails.keys().next().value as string);
      for (const dest of destinations) {
        const ctx = dest.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(copy, 0, 0);
        thumbnailPainted.get(dest)?.();
      }
    });
    return canvas;
  }

  function paintCreature(canvas: HTMLCanvasElement, look: CreatureLook, direction: number, painted?: () => void): boolean {
    const plan = planPose(look, direction, 0, creatureIndex);
    if (!plan || plan.sprites.length === 0) {
      store.cancelImages(canvas);
      return false;
    }
    store.withImages(sheetsOf(plan.sprites), SheetPriority.Ahead, () => {
      canvas.width = plan.width;
      canvas.height = plan.height;
      const context = canvas.getContext('2d');
      if (!context) return;
      const picture = context.createImageData(plan.width, plan.height);
      picture.data.set(paintPose(plan, look, readCells));
      context.putImageData(picture, 0, 0);
      painted?.();
    }, canvas);
    return true;
  }

  const stream: SpriteStream = {
    walkStepMs: WALK_STEP_MS,
    onFirstPicture: null,
    startUploads: (upload) => {
      gpuUpload = upload;
      store.allowUploads();
    },
    contextRestored: () => {
      store.dropTextures();
      view?.visit((texture, priority) => {
        if (!(texture instanceof SheetTexture)) return;
        // Dropping forgot the texture, but the scene still shows it.
        let known = textures.get(texture.sheet);
        if (!known) textures.set(texture.sheet, known = new Map());
        known.set(texture.sprite, texture);
        store.wantTexture(texture.sheet, priority);
      });
    },
    bindScene: (next) => {
      view = next;
      pictureStartedAt = null;
      pictureNeeded = 0;
      firstPictureMs = null;
      return () => { if (view === next) view = null; };
    },
    sceneDrawn: checkFirstPicture,
    viewMoved: () => store.refresh(() => {
      view?.visit((texture, priority) => { if (texture instanceof SheetTexture) store.wantTexture(texture.sheet, priority); });
    }),
    pose,
    preparePoses: (look, directions) => {
      const thing = creatureIndex.get(look.lookType);
      if (!thing) return;
      for (const direction of directions) for (let step = 0; step <= walkStepCount(thing); step++) {
        const key = poseKey(look, direction, step);
        if (!poses.has(key)) requestPose(key, look, direction, step, SheetPriority.Likely);
      }
    },
    walkStepAt: (lookType, at) => {
      const thing = creatureIndex.get(lookType);
      return thing ? 1 + Math.floor(at / WALK_STEP_MS) % walkStepCount(thing) : 0;
    },
    thumbnail,
    paintCreature,
    firstPicture: () => {
      if (pictureStartedAt === null || firstPictureMs !== null) return null;
      const outstanding = pictureOutstanding();
      if (outstanding === null) return null;
      pictureNeeded = Math.max(pictureNeeded, outstanding);
      return { ready: pictureNeeded - outstanding, needed: pictureNeeded };
    },
    pictureNeed: () => {
      if (!view) return null;
      const shown = new Set<Texture>(), textureSheets = new Set<number>(), imageSheets = new Set<number>();
      view.visit((texture, priority) => {
        if (priority > SheetPriority.OtherFloor) return;
        shown.add(texture);
        if (texture instanceof SheetTexture) textureSheets.add(texture.sheet);
      });
      for (const pose of poses.values()) if (pose !== 'empty' && shown.has(pose.texture)) pose.sheets.forEach((sheet) => imageSheets.add(sheet));
      const sorted = (sheets: Set<number>) => [...sheets].sort((a, b) => a - b);
      return { set: options.setId ?? '', textures: sorted(textureSheets), images: sorted(imageSheets) };
    },
    preload: (need) => {
      if (need.set !== (options.setId ?? '')) return { ready: 0, needed: 0 };
      // The list comes from storage, and maybe from another set of pictures.
      const known = (sheets: readonly number[], most: number) =>
        [...new Set(sheets)].filter((sheet) => Number.isInteger(sheet) && sheet >= 0 && sheet < options.sheetCount).slice(0, most);
      const textureSheets = known(need.textures, limits.textures), imageSheets = known(need.images, limits.images);
      let ready = 0;
      for (const sheet of textureSheets) {
        store.wantTexture(sheet, SheetPriority.Visible);
        if (store.isOnGpu(sheet)) ready++;
      }
      for (const sheet of imageSheets) {
        if (store.image(sheet)) ready++;
        else if (!preloading.has(sheet)) {
          preloading.add(sheet);
          // One by one: a sheet that keeps failing must not hold the others in memory.
          store.withImages([sheet], SheetPriority.Visible, () => preloading.delete(sheet));
        }
      }
      return { ready, needed: textureSheets.length + imageSheets.length };
    },
    get stats() {
      return {
        sheetsLoaded: store.stats.loaded, sheetsKnown: options.sheetCount, bytes: store.stats.bytes,
        failures: store.stats.failures, texturesResident: store.stats.textures, texturesPeak: store.stats.peakTextures,
        imagesResident: store.stats.images, poses: poses.size, poseBytes: posePictures.bytes, evictions: store.stats.evictions, firstPictureMs,
      };
    },
  };

  return {
    get, stream, dat, datIndex, creatureIndex, effectIndex, missileIndex,
    // The classic whole-file atlas has nothing here; its readers find no pages.
    atlasTextures: { pages: new Map() }, layout: new Map(), atlasPages: new Map(),
  };
}
