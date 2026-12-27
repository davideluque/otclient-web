/**
 * The whole map of the server, only its colours (#957). Made from the server's private map file by
 * `npm run assets:whole-map` and stored next to the graphics: whole-map.json names one file per floor.
 */
import { ParseError } from './parseError';

export const WHOLE_MAP = 'whole-map.json';
export const WHOLE_MAP_FORMAT = 'otc-web-map-1';
export interface WholeMapFile { format: typeof WHOLE_MAP_FORMAT; floors: { z: number; file: string }[] }
/** The file of each floor, or null where this is no whole map. */
export function readWholeMap(value: unknown): Map<number, string> | null {
  const { format, floors } = (value ?? {}) as Partial<WholeMapFile>;
  if (format !== WHOLE_MAP_FORMAT || !Array.isArray(floors)) return null;
  const files = new Map(floors.filter(floor => typeof floor?.z === 'number' && typeof floor.file === 'string').map(({ z, file }) => [z, file]));
  return files.size ? files : null;
}

/** What a floor file begins with. scripts/check-public-files.ts refuses it under any name. */
export const FLOOR_MARK = 'OTCWEBMAP1';
/** One part: 256 by 256 tiles, one pixel each, see-through where the map has nothing. */
export interface FloorPart { /** `x >> 8` and `y >> 8` of its tiles. */ column: number; row: number; png: Uint8Array }
const HEAD = FLOOR_MARK.length + 2, ENTRY = 6;
export const PART_SIDE = 256;
/** What every picture begins with: a PNG of 256 by 256. Another size could fill the memory of a TV. */
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, PART_SIDE >> 8, PART_SIDE & 255, 0, 0, PART_SIDE >> 8, PART_SIDE & 255];

/** The mark, u16 number of parts, for each part u8 column, u8 row, u32 bytes; then the pictures in the same order. */
export function packFloor(parts: readonly FloorPart[]): Uint8Array {
  if (parts.length > 0xffff) throw new Error('Too many parts for one floor of the whole map');
  const start = HEAD + parts.length * ENTRY;
  const bytes = new Uint8Array(start + parts.reduce((sum, part) => sum + part.png.length, 0)), view = new DataView(bytes.buffer);
  for (let i = 0; i < FLOOR_MARK.length; i++) bytes[i] = FLOOR_MARK.charCodeAt(i);
  view.setUint16(FLOOR_MARK.length, parts.length, true);
  let at = start;
  parts.forEach(({ column, row, png }, i) => {
    const entry = HEAD + i * ENTRY;
    view.setUint8(entry, column); view.setUint8(entry + 1, row); view.setUint32(entry + 2, png.length, true);
    bytes.set(png, at);
    at += png.length;
  });
  return bytes;
}

export function unpackFloor(bytes: Uint8Array): FloorPart[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEAD || String.fromCharCode(...bytes.subarray(0, FLOOR_MARK.length)) !== FLOOR_MARK) throw new ParseError('Not a floor of the whole map');
  const count = view.getUint16(FLOOR_MARK.length, true);
  let at = HEAD + count * ENTRY;
  if (at > bytes.length) throw new ParseError('Truncated floor of the whole map');
  const seen = new Set<number>();
  return Array.from({ length: count }, (_, i) => {
    const entry = HEAD + i * ENTRY, png = bytes.subarray(at, at += view.getUint32(entry + 2, true));
    if (at > bytes.length) throw new ParseError('Truncated floor of the whole map');
    const place = view.getUint16(entry);
    if (seen.has(place) || PNG_HEAD.some((byte, at) => png[at] !== byte)) throw new ParseError('Broken floor of the whole map');
    seen.add(place);
    return { column: view.getUint8(entry), row: view.getUint8(entry + 1), png };
  });
}
