import { Text, type TextOptions } from 'pixi.js';

/** A larger text texture than any screen here needs only costs memory. */
const MAX_RESOLUTION = 8;
let resolution = 0;
// Every live text, and whether it is drawn in dots.
const live = new Map<Text, boolean>();

/** Dots of two screen pixels on a 1080p TV; small screens keep every pixel to stay readable. */
function resolutionFor(dots: boolean): number {
  // The margin keeps a zoom of 3.9999999 at the look of 4.
  return dots ? resolution / Math.max(1, Math.floor(resolution / 2 + 0.01)) : resolution;
}

/**
 * Text inside the zoomed game world. Pixi draws a text into a texture at the
 * renderer's resolution, and the stage zoom (4 on a 1080p TV) then stretches
 * it, which blurs small names. This draws it at the size it has on screen.
 * With `dots` it is made of visible pixels, like the sprites around it.
 */
export function createWorldText(options: TextOptions, dots = false): Text {
  const text = new Text({
    ...options,
    ...(resolution > 0 && { resolution: resolutionFor(dots) }),
    // Each dot covers whole screen pixels, so it needs no smoothing.
    ...(dots && { textureStyle: { scaleMode: 'nearest' } }),
  });
  // The texture matches the screen pixel for pixel: keep it on whole pixels.
  text.roundPixels = true;
  live.set(text, dots);
  text.once('destroyed', () => live.delete(text));
  return text;
}

/** Screen pixels per world unit; call it whenever the stage zoom changes. */
export function setWorldTextScale(scale: number): void {
  if (!(scale > 0)) return;
  const next = Math.min(MAX_RESOLUTION, scale);
  if (next === resolution) return;
  resolution = next;
  for (const [text, dots] of live) text.resolution = resolutionFor(dots);
}
