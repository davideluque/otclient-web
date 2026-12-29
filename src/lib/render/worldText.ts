import { CanvasPool, Text, type TextOptions } from 'pixi.js';
import { onPageBack } from '../pageBack';

/**
 * The size of all text in the game world, in units of the interface: names are
 * as large as the text of the bars and the battle list, and Settings →
 * Interface size changes both together. The zoom of the view does not.
 */
export const WORLD_TEXT = { name: 18, speech: 20, damage: 24 } as const;
/** Screen pixels per unit that keep a name readable. */
const SMALLEST_UNIT = 11 / WORLD_TEXT.name;
/** Largest unit per zoom: where creatures are small, names are too, at most 9 of a tile's 32 pixels. Only readability goes before that. */
const LARGEST_PER_ZOOM = 9 / WORLD_TEXT.name;
/** Room for one line of a name, in units. */
const NAME_LINE = WORLD_TEXT.name * 1.2;
/** A larger text texture than any screen here needs only costs memory. */
const MAX_RESOLUTION = 8;
/** Screen pixels per world pixel, dots of the display per screen pixel, and screen pixels per unit; 0 until known. */
let zoom = 0, ratio = 1, wanted = 0, covered = { top: 0, left: 0 };
// Every live text, and whether it is drawn in dots.
const live = new Map<Text, boolean>();

export function bindWorldTextRestore(drawFrame: () => void): () => void {
  return onPageBack(() => {
    // Pixi draws all texts in a few canvases that it keeps. One that lost its memory can also have lost its colour
    // while the page believes it is still set: then the letters come out black. So the next ones are new.
    CanvasPool.clear();
    // As in Pixi's CanvasTextPipe.contextChange, make new textures on the next draw.
    for (const text of live.keys()) text.unload();
    drawFrame();
  });
}

/** World pixels per unit now. */
export function worldTextScale(): number {
  if (!zoom) return LARGEST_PER_ZOOM;
  const largest = zoom * LARGEST_PER_ZOOM;
  return Math.max(SMALLEST_UNIT, wanted > 0 ? Math.min(wanted, largest) : largest) / zoom;
}
/** On a phone, how many world pixels the bars and the map cover at the top and the chat at the left; `top` is 0 on a big screen only. */
export const worldTextCovered = (): typeof covered => zoom ? { top: covered.top / zoom, left: covered.left / zoom } : { top: 0, left: 0 };
/** World pixels that a creature's name needs above its life bar. */
export const worldNameHeight = (): number => NAME_LINE * worldTextScale();

function fit(text: Text, dots: boolean): void {
  text.scale.set(worldTextScale());
  if (!zoom) return;
  const full = worldTextScale() * zoom * ratio;
  // Above the limit each pixel of the texture covers a whole number of the display's, so nothing blurs.
  const fine = full / Math.ceil(full / MAX_RESOLUTION);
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

/** Screen pixels per unit of the interface (--world-u). True when that changed something. */
export function setWorldTextUnit(pixels: number): boolean {
  if (!(pixels > 0) || pixels === wanted) return false;
  wanted = pixels;
  fitAll();
  return true;
}

/** The same in screen pixels. */
export function setWorldTextCovered(top: number, left = 0): void { covered = { top, left }; }
