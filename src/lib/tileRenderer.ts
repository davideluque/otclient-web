import { itemPattern } from './itemPattern';
import { Container, Sprite, Texture, BufferImageSource, Rectangle } from 'pixi.js';
import type { ResolvedTile } from './tileMap';
import type { AnimationTiming, DatFile, ThingType, FrameGroup } from './dat';
import { liesFlat, risesUp } from './render/flatThings';
import { raise } from './render/elevation';
import { loopingPhaseAt } from './animationPhase';
import { DatAttr } from './dat';
import { SPRITE_SIZE } from './spr';
import type { AtlasPages, SpriteLocation } from './atlas';
import { ATLAS_SIZE } from './atlas';
import type { PlayerState } from './player';
import { extractSpritePixels, tintOutfitSprite } from './outfitTint';
import type { PicturePages } from './render/picturePages';
import { TILE_SIZE, tilePositionKey } from '../constants';

/**
 * Anything that can yield `ResolvedTile`s in a rectangular region.
 * Both the offline OTBM `TileMap` and the live network `GameWorld`
 * implement this — `renderTileRegion` doesn't care which is feeding it.
 */
export interface TileSource {
  tilesInRegion(
    x1: number, y1: number, x2: number, y2: number, z: number,
  ): Iterable<ResolvedTile>;
}

/**
 * Flat index into FrameGroup.spriteIds for a specific frame. Matches the
 * OTClient DAT sprite layout (capitals are *counts*, lowercase are
 * *indices* — distinct in our parameter names too):
 *   index = (((((phase*numPatternZ + z)*numPatternY + patY)*numPatternX + patX)
 *               *layers + layer)*height + h)*width + w
 * z-pattern index is hardcoded to 0 — nothing in Tibia 7.6 .dat actually
 * varies along z. Used by both creature rendering (with patY=0, patX=
 * direction) and ground/item rendering (with patY=tile.y%numPatternY etc.).
 */
export function spriteIndex(
  fg: FrameGroup,
  phase: number,
  patX: number,
  patY: number,
  layer: number,
  h: number,
  w: number,
): number {
  const yComponent = phase * fg.numPatternZ * fg.numPatternY + patY;
  const xyComponent = yComponent * fg.numPatternX + patX;
  return ((xyComponent * fg.layers + layer) * fg.height + h) * fg.width + w;
}

export interface PixelDisplacement {
  x: number;
  y: number;
}

const ZERO_DISPLACEMENT: PixelDisplacement = { x: 0, y: 0 };

/**
 * Pixel offset from .dat that shifts a sprite so its visible body sits on
 * the tile origin: Tibia 7.6 creatures typically declare (8, 8) — without
 * subtracting it the citizen renders down-and-right — and walls/door
 * frames use it to sit flush against the tile edge. Missing → (0, 0).
 */
export function readPixelDisplacement(thingType: ThingType): PixelDisplacement {
  const displacement = thingType.attrs.get(DatAttr.Displacement);
  if (isPixelDisplacement(displacement)) {
    return displacement;
  }
  return ZERO_DISPLACEMENT;
}

function isPixelDisplacement(value: unknown): value is PixelDisplacement {
  return (
    typeof value === 'object'
    && value !== null
    && 'x' in value
    && 'y' in value
    && typeof value.x === 'number'
    && typeof value.y === 'number'
  );
}

/** Cache key → tinted 32×32 texture, owned by the caller (main.ts). Upload it before drawing. */
export type TintedTextureCache = PicturePages;

export interface AtlasTextures {
  pages: Map<number, Texture>;
}

/**
 * Create PixiJS base textures from raw RGBA atlas page buffers.
 */
export function createAtlasTextures(pages: AtlasPages): AtlasTextures {
  const textures = new Map<number, Texture>();
  for (const [pageIndex, rgba] of pages) {
    const source = new BufferImageSource({
      resource: rgba,
      width: ATLAS_SIZE,
      height: ATLAS_SIZE,
      format: 'rgba8unorm',
      alphaMode: 'premultiply-alpha-on-upload',
      scaleMode: 'nearest',
    });
    textures.set(pageIndex, new Texture({ source }));
  }
  return { pages: textures };
}

/**
 * A pixel centre can land on a shared edge. Nearest sampling at the far
 * edge reads texel 32, the next cell's first texel. Keep the UVs just
 * inside the cell whenever Pixi computes them, leaving the full frame intact.
 */
export class AtlasCellTexture extends Texture {
  override updateUvs(): void {
    super.updateUvs();
    const { uvs, source } = this;
    const inset = 1 / 64; // In texels, well below half a screen pixel at 3×.
    const dx = inset / source.width, dy = inset / source.height;
    uvs.x0 += dx; uvs.x3 += dx;
    uvs.x1 -= dx; uvs.x2 -= dx;
    uvs.y0 += dy; uvs.y1 += dy;
    uvs.y2 -= dy; uvs.y3 -= dy;
  }
}

/**
 * Get a PixiJS Texture for a specific sprite ID by slicing from the atlas.
 */
export function getSpriteTexture(
  spriteId: number,
  atlasTextures: AtlasTextures,
  layout: Map<number, SpriteLocation>,
): Texture | null {
  const loc = layout.get(spriteId);
  if (!loc) return null;

  const base = atlasTextures.pages.get(loc.page);
  if (!base) return null;

  return new AtlasCellTexture({
    source: base.source,
    frame: new Rectangle(loc.x, loc.y, SPRITE_SIZE, SPRITE_SIZE),
  });
}

/** Build an O(1) lookup from client item ID → ThingType. */
export function buildDatIndex(dat: DatFile): Map<number, ThingType> {
  const index = new Map<number, ThingType>();
  for (const thing of dat.items) {
    index.set(thing.id, thing);
  }
  return index;
}

/** One outfit sprite cell: its texture and stage position. */
export interface SpritePiece {
  texture: Texture;
  x: number;
  y: number;
}

/**
 * The outfit cells renderPlayer draws, in paint order, without creating
 * display objects. Null when the outfit is unknown. Callers that keep a
 * creature's sprites between frames compare and reassign these, and pass
 * a memoised `spriteTexture` so an unchanged cell keeps its texture.
 */
export function playerSpritePieces(
  player: PlayerState,
  creatureIndex: Map<number, ThingType>,
  atlasTextures: AtlasTextures,
  atlasPages: AtlasPages,
  layout: Map<number, SpriteLocation>,
  tintedCache: TintedTextureCache,
  spriteTexture: (spriteId: number) => Texture | null = (id) => getSpriteTexture(id, atlasTextures, layout),
): SpritePiece[] | null {
  const creature = creatureIndex.get(player.outfit.lookType);
  if (!creature) return null;

  const fg = creature.frameGroup;
  const dir = Math.max(0, Math.min(player.direction, fg.numPatternX - 1));
  const phase = Math.max(0, Math.min(player.animationPhase, fg.animationPhases - 1));
  const hasMask = fg.layers >= 2;
  const displacement = readPixelDisplacement(creature);

  const pieces: SpritePiece[] = [];
  // Sprite index layout: (((((phase*patZ + 0)*patY + 0)*patX + dir)*layers + layer)*height + h)*width + w
  // We pick the (h, w) anchor cell pair per piece, and either compose the
  // tinted layer-0 + layer-1 outfit (when layers >= 2) or just draw layer 0.
  for (let h = fg.height - 1; h >= 0; h--) {
    for (let w = fg.width - 1; w >= 0; w--) {
      // Creatures use patX=direction and patY=0; the unified spriteIndex
      // handles the per-layer offset that creatures and items share.
      const baseIdx = spriteIndex(fg, phase, dir, 0, 0, h, w);
      const baseSpriteId = fg.spriteIds[baseIdx];
      if (!baseSpriteId) continue;

      let texture: Texture | null;
      if (hasMask) {
        const maskIdx = spriteIndex(fg, phase, dir, 0, 1, h, w);
        const maskSpriteId = fg.spriteIds[maskIdx] ?? 0;
        texture = resolveTintedTexture(baseSpriteId, maskSpriteId, player, atlasPages, layout, tintedCache);
      } else {
        texture = spriteTexture(baseSpriteId);
      }
      if (!texture) continue;

      pieces.push({
        texture,
        x: (player.x - w) * TILE_SIZE - displacement.x,
        y: (player.y - h) * TILE_SIZE - displacement.y,
      });
    }
  }
  return pieces;
}

/**
 * Render the player at its current world coordinate facing its current
 * direction. Handles creatures with multi-tile footprints (width/height > 1,
 * like dragons) and stacked layers (base outfit + colour overlay). Returns
 * null if the creature lookType isn't in the loaded .dat or no sprites
 * resolve — caller should skip adding a child in that case.
 */
export function renderPlayer(
  player: PlayerState,
  creatureIndex: Map<number, ThingType>,
  atlasTextures: AtlasTextures,
  atlasPages: AtlasPages,
  layout: Map<number, SpriteLocation>,
  tintedCache: TintedTextureCache,
): Container | null {
  const pieces = playerSpritePieces(player, creatureIndex, atlasTextures, atlasPages, layout, tintedCache);
  if (!pieces || pieces.length === 0) return null;
  const container = new Container();
  for (const piece of pieces) {
    const sprite = new Sprite(piece.texture);
    sprite.x = piece.x;
    sprite.y = piece.y;
    container.addChild(sprite);
  }
  return container;
}

function resolveTintedTexture(
  baseSpriteId: number,
  maskSpriteId: number,
  player: PlayerState,
  atlasPages: AtlasPages,
  layout: Map<number, SpriteLocation>,
  cache: TintedTextureCache,
): Texture | null {
  const { lookType, headColor, bodyColor, legsColor, feetColor } = player.outfit;
  const key = `${lookType}:${baseSpriteId}:${maskSpriteId}:${headColor}:${bodyColor}:${legsColor}:${feetColor}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const basePixels = extractSpritePixels(atlasPages, layout, baseSpriteId);
  if (!basePixels) return null;

  const maskPixels = maskSpriteId ? extractSpritePixels(atlasPages, layout, maskSpriteId) : null;
  const finalPixels = maskPixels
    ? tintOutfitSprite(basePixels, maskPixels, { head: headColor, body: bodyColor, legs: legsColor, feet: feetColor })
    : basePixels;

  return cache.add(key, finalPixels, SPRITE_SIZE, SPRITE_SIZE);
}

/**
 * Animated sprite plus its frame-by-frame texture list. The render loop
 * keeps an array of these for the visible region and swaps `sprite.texture`
 * each animation tick — no allocation per frame.
 */
let fluidObserver: ((itemId: number, subtype: number, pattern: number) => void) | null = null;

/** Playtest hook: observe the pattern chosen for each drawn splash or fluid. Null clears. */
export function setFluidPatternObserver(
  observer: ((itemId: number, subtype: number, pattern: number) => void) | null,
): void {
  fluidObserver = observer;
}

export interface AnimatedSprite {
  sprite: Sprite;
  texturesByPhase: (Texture | null)[];
  /** Where the asset set has timing. Without it every phase shows one frame. */
  timing?: AnimationTiming;
}

/** Frame length of scenery whose assets store no durations (7.6), as in the offline viewer. */
export const ITEM_FRAME_MS = 500;

/** `now` picks the phase of items that have their own timing. */
export function setItemAnimationFrame(item: AnimatedSprite, frame: number, now = frame * ITEM_FRAME_MS): void {
  let phase = item.timing ? loopingPhaseAt(item.timing, now) : frame % item.texturesByPhase.length;
  // Missing later frames, and ones still loading, hold the preceding image.
  // Phase zero is present for every registered sprite, including one first
  // seen during a gap. An intentionally empty phase is Texture.EMPTY itself.
  while (phase > 0 && !hasPicture(item.texturesByPhase[phase])) phase--;
  const texture = item.texturesByPhase[phase];
  if (texture && item.sprite.texture !== texture) item.sprite.texture = texture;
}

/** False for an empty frame and for one whose sheet is still loading. */
function hasPicture(texture: Texture | null): boolean {
  return texture !== null && (texture === Texture.EMPTY || texture.source !== Texture.EMPTY.source);
}

/** Redraw the direct children that show one of `textures`, whose pictures changed in place. */
export function refreshSprites(parent: Container, textures: ReadonlySet<Texture>): void {
  for (const child of parent.children) {
    if (!(child instanceof Sprite) || !textures.has(child.texture)) continue;
    // Pixi looks at a sprite again only when it gets another texture.
    const { texture } = child;
    child.texture = Texture.EMPTY;
    child.texture = texture;
  }
}

export interface RenderedRegion {
  container: Container;
  animated: AnimatedSprite[];
}

export function tileTextureLookup(atlasTextures: AtlasTextures, layout: Map<number, SpriteLocation>) {
  const textureCache = new Map<number, Texture | null>();
  return (spriteId: number): Texture | null => {
    const cached = textureCache.get(spriteId);
    if (cached !== undefined) return cached;
    const texture = getSpriteTexture(spriteId, atlasTextures, layout);
    textureCache.set(spriteId, texture);
    return texture;
  };
}

/**
 * Render a rectangular region of tiles into a PixiJS Container.
 * Each tile's items are stacked in order (ground first, then items on top).
 *
 * `datIndex` and `layout` should be pre-computed once and reused across frames.
 */
export function renderTileRegion(
  source: TileSource,
  datIndex: Map<number, ThingType>,
  atlasTextures: AtlasTextures,
  layout: Map<number, SpriteLocation>,
  x1: number, y1: number, x2: number, y2: number, z: number,
  skipPositions?: Set<number>,
): RenderedRegion {
  const container = new Container();
  const animated: AnimatedSprite[] = [];

  const getTexture = tileTextureLookup(atlasTextures, layout);

  for (const tile of source.tilesInRegion(x1, y1, x2, y2, z)) {
    if (skipPositions?.has(tilePositionKey(tile.x, tile.y))) continue;
    renderTile(tile, container, animated, datIndex, getTexture);
  }

  return { container, animated };
}

function hasLaterPhase(spriteIds: ArrayLike<number>, first: number, stride: number, phases: number): boolean {
  for (let p = 1; p < phases; p++) if (spriteIds[first + p * stride]) return true;
  return false;
}

export function renderTile(
  tile: ResolvedTile,
  container: Container,
  animated: AnimatedSprite[],
  datIndex: Map<number, ThingType>,
  getTexture: (spriteId: number) => Texture | null,
  getTopContainer?: () => Container,
  /** Where the tile's floor goes when it is painted before everything that stands on any tile. */
  getFloorContainer?: () => Container,
): void {
  const screenX = tile.x * TILE_SIZE;
  const screenY = tile.y * TILE_SIZE;

  // The DAT Elevation attribute is how many pixels whatever stands *on top* of
  // this item moves, up and to the left alike. It adds up along the stack, so a
  // depot box sits on its counter. What is always on top stays in its place.
  let elevation = 0;
  // The floor is the tile's things from the bottom up for as long as they lie flat.
  let floor = !!getFloorContainer;

  for (const item of tile.items) {
    const thingType = datIndex.get(item.clientId);
    if (!thingType) {
      continue;
    }
    const onTop = thingType.attrs.has(DatAttr.OnTop);
    if (floor && !onTop && (!liesFlat(thingType) || risesUp(thingType))) floor = false;
    const layerContainer = onTop ? getTopContainer?.() ?? container : floor ? getFloorContainer!() : container;
    const displacement = readPixelDisplacement(thingType);
    const raised = onTop ? 0 : elevation;

    const fg = thingType.frameGroup;
    const { width, height, layers, numPatternX, numPatternY, numPatternZ, animationPhases, spriteIds } = fg;

    // The (x, y) pattern is picked from the tile's world position so cobble
    // and other ground tiles get their natural-looking variation across a
    // stretch — the cosmetic random Tibia uses to avoid an obvious grid.
    const variant = itemPattern(thingType, item.count);
    if (fluidObserver && variant !== undefined && item.count !== undefined
        && (thingType.attrs.has(DatAttr.Splash) || thingType.attrs.has(DatAttr.FluidContainer))) {
      fluidObserver(item.clientId, item.count, variant);
    }
    const patX = variant === undefined ? ((tile.x % numPatternX) + numPatternX) % numPatternX : variant % numPatternX;
    const patY = variant === undefined ? ((tile.y % numPatternY) + numPatternY) % numPatternY : Math.floor(variant / numPatternX) % numPatternY;
    const isAnimated = animationPhases > 1;
    // Distance between adjacent animation phases in spriteIds — constant
    // per item, so we hoist it out of the inner loops and stride from the
    // phase-0 index in the animation-resolution pass below instead of
    // re-running the full spriteIndex math for every phase.
    const phaseStride = numPatternZ * numPatternY * numPatternX * layers * height * width;

    // Iterate furthest piece first, anchor (h=0, w=0) last, so painter's-
    // algorithm ordering places the anchor on top of pieces extending up
    // and to the left. Within a piece, layer 0 draws first and higher
    // layers (overlays) stack on top.
    for (let h = height - 1; h >= 0; h--) {
      for (let w = width - 1; w >= 0; w--) {
        for (let layer = 0; layer < layers; layer++) {
          const idx = spriteIndex(fg, 0, patX, patY, layer, h, w);
          const id = spriteIds[idx];
          // Where phases have their own times, an empty one is meant to show
          // nothing. 7.6 scenery holds the picture before the gap instead.
          const blank = fg.animation && isAnimated ? Texture.EMPTY : null;
          if (!id && !(blank && hasLaterPhase(spriteIds, idx, phaseStride, animationPhases))) {
            continue;
          }

          const texture = id ? getTexture(id) : blank;
          if (!texture) {
            continue;
          }

          const sprite = new Sprite(texture);
          sprite.x = screenX - w * TILE_SIZE - raised - displacement.x;
          sprite.y = screenY - h * TILE_SIZE - raised - displacement.y;
          layerContainer.addChild(sprite);

          if (isAnimated) {
            // Pre-resolve every animation frame's texture so the ticker
            // can swap by reference — no allocation per frame.
            const texturesByPhase: (Texture | null)[] = new Array(animationPhases);
            for (let p = 0; p < animationPhases; p++) {
              const phaseId = spriteIds[idx + p * phaseStride];
              texturesByPhase[p] = phaseId ? getTexture(phaseId) : blank;
            }
            animated.push(fg.animation ? { sprite, texturesByPhase, timing: fg.animation } : { sprite, texturesByPhase });
          }
        }
      }
    }

    elevation = raise(elevation, thingType);
  }
}
