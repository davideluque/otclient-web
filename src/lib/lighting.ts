import { Application, Container, Graphics, RenderTexture, Sprite, Texture } from 'pixi.js';
import type { TileSource } from './tileRenderer';
import type { ThingType, Light } from './dat';
import { DatAttr } from './dat';
import type { Pixel } from './types';
import { TILE_SIZE } from '../constants';
import { raise } from './render/elevation';

const MASK_SIZE: Pixel = 256;
const MAX_INTENSITY = 7;

export interface LightSource {
  x: number;
  y: number;
  intensity: number;
  color: number;
}

/** Place a creature-carried light at its rendered (possibly interpolated) position. */
export function creatureLightSource(
  creature: { lightLevel: number; lightColor: number },
  position: { x: number; y: number },
): LightSource {
  return {
    x: position.x,
    y: position.y,
    intensity: creature.lightLevel,
    color: tibiaColorToHex(creature.lightColor),
  };
}

export interface LightingOptions {
  /** Base ambient color the framebuffer is filled with. Darker = darker night. */
  ambientColor: number;
  /** If false, lighting is bypassed entirely (full daylight). */
  enabled: boolean;
  /**
   * Lights that don't live on tiles as items — creature-carried lights
   * (torches in hand, the player's own glow) gathered by the caller.
   */
  extraLights?: LightSource[];
  /**
   * A {@link collectTileLights} result for the same region and floors.
   * Tile lights only change with the tiles, so callers that rebuild the
   * overlay for creature motion pass a cached list instead of rescanning.
   */
  tileLights?: readonly LightSource[];
}

/** localStorage key + defaults for the player's brightness preference. */
const BRIGHTNESS_KEY = 'otclient.brightness';
/** Brightness at night, in per cent, for whoever never chose one: as in Tibia. */
export const NIGHT_BRIGHTNESS = 20;
export const FIXED_BRIGHTNESS = 100;

// In-memory cache: loadBrightness is on the render path (per repaint),
// and localStorage.getItem is synchronous blocking I/O. Null: nothing chosen.
let brightnessCache: number | null | undefined;
export type LightMode = 'follow' | 'fixed';
const MODE_KEY = 'otclient.lightMode';
let modeCache: LightMode | null = null;

export function loadLightMode(): LightMode {
  if (modeCache) return modeCache;
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === 'follow' || saved === 'fixed') return modeCache = saved;
  } catch { /* storage blocked */ }
  return modeCache = 'follow';
}

export function saveLightMode(mode: LightMode): void {
  modeCache = mode;
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* session only */ }
}

function chosenBrightness(): number | null {
  if (brightnessCache !== undefined) return brightnessCache;
  try {
    const stored = localStorage.getItem(BRIGHTNESS_KEY);
    // getItem → null for new users; Number(null) is 0, which would
    // look like a choice of full brightness.
    if (stored !== null) {
      const raw = Number(stored);
      if (Number.isFinite(raw) && raw >= 0 && raw <= 100) return brightnessCache = raw;
    }
  } catch { /* storage blocked */ }
  return brightnessCache = null;
}

/** In Follow mode how dark a night may get, in Fixed mode how bright it always is. */
export function loadBrightness(): number {
  return chosenBrightness() ?? (loadLightMode() === 'follow' ? 100 - NIGHT_BRIGHTNESS : FIXED_BRIGHTNESS);
}

export function saveBrightness(pct: number): void {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  brightnessCache = clamped;
  try {
    localStorage.setItem(BRIGHTNESS_KEY, String(clamped));
  } catch { /* storage blocked — session-only via the cache */ }
}

/** A percentage that starts at another value while the light follows the game: with a fixed light nothing gets darker unasked. */
function share(key: string, following: number, fixed: number) {
  let cache: number | null | undefined;
  const standard = (): number => loadLightMode() === 'follow' ? following : fixed;
  return {
    standard,
    get(): number {
      if (cache === undefined) {
        cache = null;
        try {
          const saved = Number(localStorage.getItem(key) ?? NaN);
          if (saved >= 0 && saved <= 100) cache = saved;
        } catch { /* storage blocked */ }
      }
      return cache ?? standard();
    },
    set(pct: number): void {
      cache = Math.max(0, Math.min(100, Math.round(pct)));
      try { localStorage.setItem(key, String(cache)); } catch { /* session only */ }
    },
    forget(): void { cache = undefined; },
  };
}
/** How bright the levels below the character are: the "level separator" of Tibia. */
export const levelsBelow = share('otclient.levelsBelow', 80, 100);
/** How strong the shade under a roof is: the "indoor effect" of Tibia. */
export const indoorShade = share('otclient.indoorShade', 50, 0);
/** At full strength. Measured in pictures of Tibia, away from the lamps. */
const DARKEST_ROOM = .4;

// A tint costs nothing to paint, a dark layer over the picture would.
const grey = (brightness: number): number => Math.round(brightness * 255) * 0x10101;
export const levelTint = (z: number, playerZ: number): number => z > playerZ ? grey(levelsBelow.get() / 100) : 0xffffff;
export const roofTint = (): number => grey(1 - DARKEST_ROOM * indoorShade.get() / 100);

/** Test hook: drop the in-memory cache so loadBrightness re-reads storage. */
export function resetBrightnessCache(): void {
  levelsBelow.forget();
  indoorShade.forget();
  brightnessCache = undefined;
  modeCache = null;
}

export const NIGHT_AMBIENT: LightingOptions = {
  ambientColor: 0x404868,
  enabled: true,
};

// A normal white sky reaches the viewer's moonlight colour at Jamera's
// night level. The tint fades continuously towards both daylight and black.
const NIGHT_LEVEL = 40;
const DAY_LEVEL = 250;
const skyPalette = Array.from({ length: 256 }, (_, level) => {
  const tint = Math.max(0, Math.min(level / NIGHT_LEVEL, (DAY_LEVEL - level) / (DAY_LEVEL - NIGHT_LEVEL)));
  const channel = (shift: number) => {
    const moon = (NIGHT_AMBIENT.ambientColor >> shift) & 255;
    return Math.round(level + (moon - NIGHT_LEVEL) * tint);
  };
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
});

/** Night tint applies to a neutral sky. Coloured server light retains its hue. */
export function computeAmbient(level: number, colorIndex: number, brightnessPct: number): number {
  const server = tibiaColorToHex(colorIndex);
  const intensity = Math.max(0, Math.min(255, Math.round(level)));
  const neutral = server === 0xffffff;
  const base = neutral ? skyPalette[intensity] : server;
  const brightness = Math.max(0, Math.min(100, brightnessPct)) / 100;
  const scale = neutral ? brightness : brightness * intensity / 255;
  if (scale === 1) return base;
  const channel = (shift: number) => Math.round(((base >> shift) & 255) * scale);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Fixed strength at which the slider reproduces the viewer's moonlight colour. */
export const FIXED_MOON_STRENGTH = 0.28;

/** Fixed mode walks the same sky palette as Follow: black to moonlight up to
 * FIXED_MOON_STRENGTH, then fading to neutral white at 100%. */
function fixedSkyLevel(strength: number): number {
  if (strength <= FIXED_MOON_STRENGTH) return NIGHT_LEVEL * strength / FIXED_MOON_STRENGTH;
  return NIGHT_LEVEL + (strength - FIXED_MOON_STRENGTH) / (1 - FIXED_MOON_STRENGTH) * (255 - NIGHT_LEVEL);
}

/** In Follow mode the level controls how much of the server's darkness
 * is visible. In Fixed mode it is the ambient brightness itself. */
export function computePlayerAmbient(level: number, color: number, mode: LightMode, pct: number): number {
  const strength = Math.max(0, Math.min(100, pct)) / 100;
  if (mode === 'fixed') return computeAmbient(fixedSkyLevel(strength), 215, 100);
  if (strength === 0) return 0xffffff;
  const ambient = computeAmbient(level, color, 100);
  if (strength === 1) return ambient;
  const mix = (shift: number) => Math.round(255 - (255 - ((ambient >> shift) & 255)) * strength);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

export const DAY_AMBIENT: LightingOptions = {
  ambientColor: 0xffffff,
  enabled: false,
};

/**
 * Soft radial mask used as the bubble for every light source. Quadratic
 * falloff with a small solid bright core, matching OTClient's bubble.
 */
export function createLightMaskTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = MASK_SIZE;
  canvas.height = MASK_SIZE;
  const ctx = canvas.getContext('2d')!;
  const c = MASK_SIZE / 2;
  const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.1, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  gradient.addColorStop(0.5, 'rgba(255,255,255,0.36)');
  gradient.addColorStop(0.7, 'rgba(255,255,255,0.14)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  return Texture.from(canvas);
}

/**
 * Convert a Tibia 7.6 palette index (0-215) to a 24-bit RGB hex color.
 * The palette is a 6×6×6 cube; each component takes one of {0, 51, 102, 153, 204, 255}.
 */
export function tibiaColorToHex(paletteIndex: number): number {
  const idx = Math.max(0, Math.min(215, paletteIndex));
  const r = (Math.floor(idx / 36) % 6) * 51;
  const g = (Math.floor(idx / 6) % 6) * 51;
  const b = (idx % 6) * 51;
  return (r << 16) | (g << 8) | b;
}

/**
 * `zs` is one floor or the whole drawn stack — multi-floor rendering
 * merges every drawn floor's sources into ONE overlay (design doc: no
 * per-floor light layers, classic behavior). Gathering stays per-floor-
 * accurate: only the listed floors contribute, so a torch in the sealed
 * cellar can't glow through the ground. The plain-number form keeps the
 * offline viewer's single-floor call site unchanged.
 *
 * With `cameraZ` set, each source lands at its SCREEN cell — shifted by
 * (z − cameraZ) like its floor's container (floorStack.floorLayerOffset)
 * — so a torch on iso-shifted stairs glows on the art, not a tile off.
 */
export function* gatherLights(
  tileMap: TileSource,
  datIndex: Map<number, ThingType>,
  x1: number, y1: number, x2: number, y2: number,
  zs: number | readonly number[],
  cameraZ?: number,
): Generator<LightSource> {
  for (const z of typeof zs === 'number' ? [zs] : zs) {
    const dz = cameraZ === undefined ? 0 : z - cameraZ;
    for (const tile of tileMap.tilesInRegion(x1 - dz, y1 - dz, x2 - dz, y2 - dz, z)) {
      let elevation = 0;
      for (const item of tile.items) {
        const tt = datIndex.get(item.clientId);
        if (!tt) continue;
        // A lamp on a table glows where it is drawn.
        const raised = tt.attrs.has(DatAttr.OnTop) ? 0 : elevation / TILE_SIZE;
        elevation = raise(elevation, tt);
        const light = tt.attrs.get(DatAttr.Light) as Light | undefined;
        if (!light || light.intensity === 0) continue;
        yield {
          x: tile.x + dz - raised,
          y: tile.y + dz - raised,
          intensity: light.intensity,
          color: tibiaColorToHex(light.color),
        };
      }
    }
  }
}

/**
 * Tile-item light sources whose bubble can reach the x1..y2 region: the
 * gather rect is expanded by MAX_INTENSITY tiles so a light just outside
 * still contributes and torches don't pop in at the screen edges.
 */
export function collectTileLights(
  tileMap: TileSource,
  datIndex: Map<number, ThingType>,
  x1: number, y1: number, x2: number, y2: number,
  zs: number | readonly number[],
  cameraZ?: number,
): LightSource[] {
  return [...gatherLights(
    tileMap, datIndex,
    x1 - MAX_INTENSITY, y1 - MAX_INTENSITY,
    x2 + MAX_INTENSITY, y2 + MAX_INTENSITY,
    zs, cameraZ,
  )];
}

/**
 * Everything {@link buildIlluminationOverlay} paints into its texture: two
 * calls whose keys match render the same pixels, so the caller can keep the
 * old texture and only move its sprite to the new region's corner. Sources
 * are keyed relative to (x1, y1) because the texture is drawn that way.
 */
export function lightContentKey(
  ambientColor: number,
  x1: number, y1: number, x2: number, y2: number,
  tileLights: readonly LightSource[],
  extraLights: readonly LightSource[],
): string {
  let key = `${ambientColor}:${x2 - x1}:${y2 - y1}`;
  for (const l of tileLights) key += `|${l.x - x1},${l.y - y1},${l.intensity},${l.color}`;
  key += '/';
  for (const l of extraLights) key += `|${l.x - x1},${l.y - y1},${l.intensity},${l.color}`;
  return key;
}

/**
 * Recycles light-bubble sprites across overlay rebuilds. Each call to
 * {@link buildIlluminationOverlay} resets the in-use counter, then borrows
 * sprites in order; new ones are minted only when the previous frame's high-
 * water mark is exceeded. Sprites are detached from their parent automatically
 * when the scratch scene is destroyed at the end of each overlay build, so
 * `acquire` can safely re-parent them next call.
 */
export class LightSpritePool {
  private sprites: Sprite[] = [];
  private inUse = 0;

  acquire(mask: Texture): Sprite {
    let sprite = this.sprites[this.inUse];
    if (!sprite) {
      sprite = new Sprite(mask);
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      this.sprites[this.inUse] = sprite;
    } else if (sprite.texture !== mask) {
      // Honor the mask passed by the caller — without this, a reused sprite
      // would silently keep the texture it was created with.
      sprite.texture = mask;
    }
    this.inUse++;
    return sprite;
  }

  reset(): void {
    this.inUse = 0;
  }

  destroy(): void {
    for (const sprite of this.sprites) sprite.destroy();
    this.sprites.length = 0;
    this.inUse = 0;
  }
}

/**
 * Build an illumination map by rendering the ambient color + all visible lights
 * into the caller-owned RenderTexture, then returning a multiply-blended Sprite
 * that composites over the rendered map. This is the OTClient approach: lights
 * *brighten* the darkness rather than overlaying it.
 *
 * Memory model: the caller owns `texture` and `pool` — both persist across
 * rebuilds. The texture is resized in place when the visible region changes
 * (cheap), and light bubbles are borrowed from the pool instead of allocated.
 * The returned Sprite is short-lived (one per call) and may be destroyed by
 * the caller without affecting the underlying texture.
 *
 * `zs` (one floor or the drawn stack, see gatherLights) merge into one
 * overlay — no per-floor light layers, classic behavior. Pass `cameraZ`
 * so off-camera-floor sources land at their perspective-shifted screen
 * cell, matching the floor containers' iso offsets.
 */
export function buildIlluminationOverlay(
  app: Application,
  tileMap: TileSource,
  datIndex: Map<number, ThingType>,
  mask: Texture,
  texture: RenderTexture,
  pool: LightSpritePool,
  x1: number, y1: number, x2: number, y2: number,
  zs: number | readonly number[],
  opts: LightingOptions,
  cameraZ?: number,
): Sprite {
  const w = (x2 - x1 + 1) * TILE_SIZE;
  const h = (y2 - y1 + 1) * TILE_SIZE;

  // Resize is a no-op when dimensions already match. Without this, panning
  // even one tile would force a costly reallocation of the GPU texture.
  if (texture.width !== w || texture.height !== h) {
    texture.resize(w, h);
  }

  pool.reset();
  const scene = new Container();

  // Base ambient fill. The framebuffer color where no light reaches.
  // Allocated per-call — Graphics holds GPU geometry that needs an explicit
  // destroy below; pooling it would mean tracking another piece of state
  // for very little win (one allocation vs N for the light bubbles).
  const ambient = new Graphics();
  ambient.rect(0, 0, w, h).fill({ color: opts.ambientColor });
  scene.addChild(ambient);

  // Each light additively brightens the framebuffer in its area.
  const addBubble = (light: LightSource): void => {
    const sprite = pool.acquire(mask);
    sprite.x = (light.x - x1) * TILE_SIZE + TILE_SIZE / 2;
    sprite.y = (light.y - y1) * TILE_SIZE + TILE_SIZE / 2;
    const radius = Math.min(light.intensity, MAX_INTENSITY) * TILE_SIZE / 2;
    sprite.width = radius * 2;
    sprite.height = radius * 2;
    sprite.tint = light.color;
    scene.addChild(sprite);
  };

  const tileLights = opts.tileLights ?? collectTileLights(tileMap, datIndex, x1, y1, x2, y2, zs, cameraZ);
  for (const light of tileLights) addBubble(light);
  // Creature-carried lights (torches in hand, the player's glow) come
  // from the caller — they live on creatures, not tile items.
  for (const light of opts.extraLights ?? []) addBubble(light);

  app.renderer.render({ container: scene, target: texture, clear: true });

  // scene.destroy() without `{ children: true }` removes children (parent =
  // null) but does NOT destroy them — pool sprites survive for next call.
  // The ambient Graphics is one-shot; destroy it to release its GPU geometry.
  ambient.destroy();
  scene.destroy();

  const overlay = new Sprite(texture);
  overlay.x = x1 * TILE_SIZE;
  overlay.y = y1 * TILE_SIZE;
  overlay.blendMode = 'multiply';
  return overlay;
}
