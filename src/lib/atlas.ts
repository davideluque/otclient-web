import { SPRITE_SIZE } from './spr';
import type { SprFile } from './spr';
import { decodeSpriteInto } from './spr';
import type { DatFile } from './dat';
import type { Pixel } from './types';

/** Maximum atlas texture dimension (most GPUs support at least 2048). */
export const ATLAS_SIZE: Pixel = 2048;

/** Number of sprites per row/column in one atlas page. */
export const SPRITES_PER_ROW = ATLAS_SIZE / SPRITE_SIZE; // 64

/** Number of sprites that fit in one atlas page. */
export const SPRITES_PER_PAGE = SPRITES_PER_ROW * SPRITES_PER_ROW; // 4096

export interface SpriteLocation {
  page: number;
  x: Pixel;
  y: Pixel;
}

export type AtlasPages = Map<number, Uint8Array>;

/**
 * Compute atlas page, x, y for every sprite ID (1-based).
 * Returns a Map from spriteId → SpriteLocation.
 */
export function computeAtlasLayout(
  spriteCount: number,
  referencedSpriteIds?: Iterable<number>,
): Map<number, SpriteLocation> {
  const layout = new Map<number, SpriteLocation>();
  const spriteIds = referencedSpriteIds ?? denseSpriteIds(spriteCount);

  for (const spriteId of spriteIds) {
    if (!Number.isInteger(spriteId) || spriteId < 1 || spriteId > spriteCount) continue;

    const denseIndex = spriteId - 1;
    const page = Math.floor(denseIndex / SPRITES_PER_PAGE);
    const indexInPage = denseIndex % SPRITES_PER_PAGE;
    const col = indexInPage % SPRITES_PER_ROW;
    const row = Math.floor(indexInPage / SPRITES_PER_ROW);
    layout.set(spriteId, {
      page,
      x: col * SPRITE_SIZE,
      y: row * SPRITE_SIZE,
    });
  }
  return layout;
}

function* denseSpriteIds(spriteCount: number): Generator<number> {
  for (let spriteId = 1; spriteId <= spriteCount; spriteId++) {
    yield spriteId;
  }
}

/**
 * Build the set of sprite IDs the atlas needs to contain. Includes
 * every item, creature, effect, and missile sprite in the .dat — not
 * just those placed by the initial OTBM region. This ensures
 * dynamically expanded regions and one-shot combat effects render
 * correctly without runtime atlas rebuilds.
 */
export function collectReferencedSpriteIds(dat: DatFile): Set<number> {
  const referenced = new Set<number>();

  for (const item of dat.items) {
    for (const spriteId of item.frameGroup.spriteIds) {
      if (spriteId > 0) referenced.add(spriteId);
    }
  }

  for (const creature of dat.creatures) {
    for (const spriteId of creature.frameGroup.spriteIds) {
      if (spriteId > 0) referenced.add(spriteId);
    }
  }

  for (const effect of dat.effects) {
    for (const spriteId of effect.frameGroup.spriteIds) {
      if (spriteId > 0) referenced.add(spriteId);
    }
  }

  for (const missile of dat.missiles) {
    for (const spriteId of missile.frameGroup.spriteIds) {
      if (spriteId > 0) referenced.add(spriteId);
    }
  }

  return referenced;
}

/**
 * Build atlas page RGBA buffers by decoding all sprites and packing them.
 * Returns sparse Uint8Array pages keyed by stable dense page index.
 */
export function buildAtlasPages(spr: SprFile, referencedSpriteIds?: Iterable<number>): AtlasPages {
  const builder = atlasPageBuilder(spr, referencedSpriteIds);
  builder.step(Infinity);
  return builder.pages;
}

/** Sprites decoded between deadline checks in the sliced build. */
const SLICE_CHECK_EVERY = 64;

/**
 * Same result as buildAtlasPages, decoded in slices of about `sliceMs`
 * with a macrotask yield between them. The full decode is a multi-second
 * single task on a TV-class CPU; slicing it keeps the login screen and
 * controller input responsive while it runs in the background.
 */
export async function buildAtlasPagesSliced(
  spr: SprFile,
  referencedSpriteIds?: Iterable<number>,
  sliceMs = 12,
  yieldToEventLoop: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 0)),
): Promise<AtlasPages> {
  const builder = atlasPageBuilder(spr, referencedSpriteIds);
  for (;;) {
    const deadline = performance.now() + sliceMs;
    let done: boolean;
    // At least one batch per slice, so progress never depends on the clock.
    do done = builder.step(SLICE_CHECK_EVERY); while (!done && performance.now() < deadline);
    if (done) return builder.pages;
    await yieldToEventLoop();
  }
}

function atlasPageBuilder(spr: SprFile, referencedSpriteIds?: Iterable<number>) {
  const pageByteSize = ATLAS_SIZE * ATLAS_SIZE * 4;
  const stride = ATLAS_SIZE * 4;
  const pages: AtlasPages = new Map();
  const entries = [...computeAtlasLayout(spr.spriteCount, referencedSpriteIds)];
  const bytes = new Uint8Array(spr.buffer);
  let index = 0;
  let pageIndex = 0;
  // Pages are only allocated once a sprite on them decodes, as before.
  const target = () => {
    let page = pages.get(pageIndex);
    if (!page) {
      page = new Uint8Array(pageByteSize);
      pages.set(pageIndex, page);
    }
    return page;
  };
  return {
    pages,
    /** Decode up to `count` sprites; true once every sprite is placed. */
    step(count: number): boolean {
      const end = Math.min(entries.length, index + count);
      for (; index < end; index++) {
        const [spriteId, loc] = entries[index];
        pageIndex = loc.page;
        decodeSpriteInto(spr, spriteId, bytes, target, (loc.y * ATLAS_SIZE + loc.x) * 4, stride);
      }
      return index >= entries.length;
    },
  };
}
