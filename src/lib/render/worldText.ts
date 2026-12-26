import { Text, type TextOptions } from 'pixi.js';

/**
 * The size of all text in the game world, in units of the interface: names are
 * as large as the text of the bars and the battle list, and Settings →
 * Interface size changes both together. The zoom of the view does not.
 */
export const WORLD_TEXT = { name: 18, speech: 20, damage: 24 } as const;
/** Screen pixels per unit that keep a name readable. */
const SMALLEST_UNIT = 11 / WORLD_TEXT.name;
/** Largest unit per zoom: a small screen shows small creatures, and a name is never larger than 9 of a tile's 32 pixels. */
const LARGEST_PER_ZOOM = 9 / WORLD_TEXT.name;
/** A larger text texture than any screen here needs only costs memory. */
const MAX_RESOLUTION = 8;
/** Screen pixels per world pixel, dots of the display per screen pixel, and screen pixels per unit; 0 until known. */
let zoom = 0, ratio = 1, wanted = 0;
// Every live text, and whether it is drawn in dots.
const live = new Map<Text, boolean>();

function fit(text: Text, dots: boolean): void {
  if (!zoom) { text.scale.set(LARGEST_PER_ZOOM); return; }
  const largest = zoom * LARGEST_PER_ZOOM, unit = Math.max(SMALLEST_UNIT, wanted > 0 ? Math.min(wanted, largest) : largest);
  const fine = Math.min(MAX_RESOLUTION, unit * ratio);
  text.scale.set(unit / zoom);
  // Dots of whole pixels, as long as the letters keep enough of them. The margin keeps 1.9999999 at the look of 2.
  text.resolution = dots ? fine / Math.max(1, Math.floor(fine + 0.01)) : fine;
}
function fitAll(): void { for (const [text, dots] of live) fit(text, dots); }

/**
 * Text inside the zoomed game world, with a font size from WORLD_TEXT. Pixi
 * would draw it into a texture at the renderer's resolution, and the zoom of
 * the stage then stretches and blurs it. This draws it at its size on screen.
 * With `dots` it is made of visible pixels on a very fine display, like the sprites around it.
 */
export function createWorldText(options: TextOptions, dots = false): Text {
  const text = new Text({
    ...options,
    // Each dot covers whole screen pixels, so it needs no smoothing.
    ...(dots && { textureStyle: { scaleMode: 'nearest' } }),
  });
  // The texture matches the screen pixel for pixel: keep it on whole pixels.
  text.roundPixels = true;
  fit(text, dots);
  live.set(text, dots);
  text.once('destroyed', () => live.delete(text));
  return text;
}

/** Call it whenever the zoom of the stage or the display changes. */
export function setWorldTextZoom(nextZoom: number, nextRatio = 1): void {
  if (!(nextZoom > 0) || !(nextRatio > 0) || nextZoom === zoom && nextRatio === ratio) return;
  zoom = nextZoom;
  ratio = nextRatio;
  fitAll();
}

/** Screen pixels per unit of the interface (--world-u). */
export function setWorldTextUnit(pixels: number): void {
  if (!(pixels > 0) || pixels === wanted) return;
  wanted = pixels;
  fitAll();
}
