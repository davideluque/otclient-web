import { Text, type TextOptions } from 'pixi.js';

/** A larger text texture than any screen here needs only costs memory. */
const MAX_RESOLUTION = 8;
let resolution = 0;
const live = new Set<Text>();

/**
 * Text inside the zoomed game world. Pixi draws a text into a texture at the
 * renderer's resolution, and the stage zoom (4 on a 1080p TV) then stretches
 * it, which blurs small names. This draws it at the size it has on screen.
 */
export function createWorldText(options: TextOptions): Text {
  const text = new Text(resolution > 0 ? { ...options, resolution } : options);
  // The texture matches the screen pixel for pixel: keep it on whole pixels.
  text.roundPixels = true;
  live.add(text);
  text.once('destroyed', () => live.delete(text));
  return text;
}

/** Screen pixels per world unit; call it whenever the stage zoom changes. */
export function setWorldTextScale(scale: number): void {
  if (!(scale > 0)) return;
  const next = Math.min(MAX_RESOLUTION, scale);
  if (next === resolution) return;
  resolution = next;
  for (const text of live) text.resolution = next;
}
