import { DatAttr, type ThingType } from './dat';

/** The colour a thing has on the map, 0 to 215, or null. */
export function mapColour(thing: ThingType | undefined): number | null {
  const colour = thing?.attrs.get(DatAttr.MinimapColor);
  return typeof colour === 'number' ? (colour & 255) % 216 : null;
}

/**
 * Tibia's automap colors are indices into the 216-color web-safe cube:
 * r = (i/36)*51, g = ((i/6)%6)*51, b = (i%6)*51.
 */
export function minimapIndexToRgb(index: number): number {
  const i = index & 0xff;
  const r = Math.floor(i / 36) % 6 * 51;
  const g = Math.floor(i / 6) % 6 * 51;
  const b = (i % 6) * 51;
  return (r << 16) | (g << 8) | b;
}
