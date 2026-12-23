// Reader for the official client's appearances file (protobuf) and its
// compressed sprite sheets. Only the fields the converter needs.

import { decodeLzma, lzmaProperties } from './lzma';

type FieldVisitor = (field: number, value: number, bytes: Uint8Array | null) => void;

/** Walk one protobuf message. Length-delimited values arrive in `bytes`, all others in `value`. */
function readMessage(data: Uint8Array, visit: FieldVisitor): void {
  let at = 0;
  // Negative numbers take ten bytes; keeping the low 32 bits as signed covers every field used here.
  const varint = (): number => {
    let low = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= data.length || shift > 63) throw new Error('Invalid protobuf data');
      const byte = data[at++];
      if (shift < 32) low |= (byte & 0x7f) << shift;
      if (byte < 0x80) return low;
    }
  };
  while (at < data.length) {
    const key = varint();
    const wire = key & 7;
    if (wire === 0) visit(key >>> 3, varint(), null);
    else if (wire === 1 || wire === 5) {
      visit(key >>> 3, 0, null);
      at += wire === 1 ? 8 : 4;
    } else if (wire === 2) {
      const length = varint();
      if (length < 0 || at + length > data.length) throw new Error('Invalid protobuf data');
      visit(key >>> 3, 0, data.subarray(at, at + length));
      at += length;
    } else throw new Error(`Unsupported protobuf wire type ${wire}`);
  }
}

/** The numeric fields of a message, last one winning. */
function readFields(data: Uint8Array): Map<number, number> {
  const fields = new Map<number, number>();
  readMessage(data, (field, value) => { fields.set(field, value); });
  return fields;
}

/** A repeated number, packed or not. */
function pushNumbers(out: number[], value: number, bytes: Uint8Array | null): void {
  if (!bytes) { out.push(value >>> 0); return; }
  for (let at = 0; at < bytes.length;) {
    let number = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[at++];
      number |= (byte & 0x7f) << shift;
      if (byte < 0x80 || at >= bytes.length) break;
    }
    out.push(number >>> 0);
  }
}

export interface AppearanceAnimation {
  synchronized: boolean;
  randomStart: boolean;
  startPhase: number;
  /** -1 back and forth, 0 forever, 1 `loopCount` times. */
  loopType: number;
  loopCount: number;
  durations: Array<[number, number]>;
}

export interface AppearanceGroup {
  /** 0 standing outfit, 1 walking outfit, 2 object. */
  kind: number;
  patternX: number;
  patternY: number;
  patternZ: number;
  layers: number;
  spriteIds: number[];
  animation?: AppearanceAnimation;
}

export interface Appearance {
  id: number;
  groups: AppearanceGroup[];
  /** Flag number to its fields; flags without data have an empty map. */
  flags: Map<number, Map<number, number>>;
}

export interface Appearances {
  objects: Map<number, Appearance>;
  outfits: Map<number, Appearance>;
  effects: Map<number, Appearance>;
  missiles: Map<number, Appearance>;
}

function readAnimation(data: Uint8Array): AppearanceAnimation {
  const animation: AppearanceAnimation = {
    synchronized: false, randomStart: false, startPhase: 0, loopType: 0, loopCount: 0, durations: [],
  };
  readMessage(data, (field, value, bytes) => {
    if (field === 1) animation.startPhase = value;
    else if (field === 2) animation.synchronized = value !== 0;
    else if (field === 3) animation.randomStart = value !== 0;
    else if (field === 4) animation.loopType = value;
    else if (field === 5) animation.loopCount = value;
    else if (field === 6 && bytes) {
      const phase = readFields(bytes);
      animation.durations.push([phase.get(1) ?? 0, phase.get(2) ?? 0]);
    }
  });
  return animation;
}

function readGroup(data: Uint8Array): AppearanceGroup {
  const group: AppearanceGroup = { kind: 0, patternX: 1, patternY: 1, patternZ: 1, layers: 1, spriteIds: [] };
  readMessage(data, (field, value, bytes) => {
    if (field === 1) group.kind = value;
    else if (field === 3 && bytes) readMessage(bytes, (inner, number, content) => {
      if (inner === 1) group.patternX = number;
      else if (inner === 2) group.patternY = number;
      else if (inner === 3) group.patternZ = number;
      else if (inner === 4) group.layers = number;
      else if (inner === 5) pushNumbers(group.spriteIds, number, content);
      else if (inner === 6 && content) group.animation = readAnimation(content);
    });
  });
  return group;
}

function readAppearance(data: Uint8Array): Appearance {
  const appearance: Appearance = { id: 0, groups: [], flags: new Map() };
  readMessage(data, (field, value, bytes) => {
    if (field === 1) appearance.id = value;
    else if (field === 2 && bytes) appearance.groups.push(readGroup(bytes));
    else if (field === 3 && bytes) readMessage(bytes, (flag, set, content) => {
      if (content) appearance.flags.set(flag, readFields(content));
      else if (set) appearance.flags.set(flag, new Map());
    });
  });
  return appearance;
}

export function parseAppearances(data: Uint8Array): Appearances {
  const result: Appearances = { objects: new Map(), outfits: new Map(), effects: new Map(), missiles: new Map() };
  const lists = [result.objects, result.outfits, result.effects, result.missiles];
  readMessage(data, (field, _value, bytes) => {
    const list = lists[field - 1] as Map<number, Appearance> | undefined;
    if (!list || !bytes) return;
    const appearance = readAppearance(bytes);
    list.set(appearance.id, appearance);
  });
  return result;
}

// --- Sprite sheets ---

export interface CatalogSheet {
  file: string;
  spritetype: number;
  firstspriteid: number;
  lastspriteid: number;
}

export interface Catalog {
  appearances: string;
  sheets: CatalogSheet[];
}

export function parseCatalog(json: string): Catalog {
  const entries = JSON.parse(json) as Array<Partial<CatalogSheet> & { type?: string }>;
  const appearances = entries.find((entry) => entry.type === 'appearances')?.file;
  if (!appearances) throw new Error('catalog-content.json lists no appearances file');
  const sheets = entries.filter((entry) => entry.type === 'sprite') as CatalogSheet[];
  return { appearances, sheets: sheets.sort((a, b) => a.firstspriteid - b.firstspriteid) };
}

export const SHEET_SIZE = 384;
const CELL = 32;
/** Bytes of a 32x32 RGBA cell. */
export const CELL_BYTES = CELL * CELL * 4;

/** Sprite size in cells (width, height) per catalog `spritetype`. */
const SPRITE_TYPES = [[1, 1], [1, 2], [2, 1], [2, 2]] as const;

export function spriteCells(sheet: CatalogSheet): readonly [width: number, height: number] {
  const size = SPRITE_TYPES[sheet.spritetype] as readonly [number, number] | undefined;
  if (!size) throw new Error(`Unknown sprite type ${sheet.spritetype}`);
  return size;
}

/** Decompress one sheet file to its BGRA pixels, bottom row first. */
export function decodeSheet(file: Uint8Array): Uint8Array {
  // Zero padding, a 5-byte marker and a variable-length size come before the LZMA header.
  let at = 0;
  while (at < file.length && file[at] === 0) at++;
  at += 5;
  while (file[at] & 0x80) at++;
  at++;
  const pixelBytes = SHEET_SIZE * SHEET_SIZE * 4;
  // 13 bytes: properties, u32 dictionary size, u64 size. The image header may be up to 256 bytes.
  const bitmap = decodeLzma(file, at + 13, lzmaProperties(file[at]), pixelBytes + 256);
  const view = new DataView(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength);
  const start = view.getUint32(10, true);
  if (bitmap[0] !== 0x42 || bitmap[1] !== 0x4d || view.getInt32(18, true) !== SHEET_SIZE
    || view.getInt32(22, true) !== SHEET_SIZE || view.getUint16(28, true) !== 32 || start + pixelBytes > bitmap.length) {
    throw new Error('Sprite sheet is not a 384x384 32-bit bitmap');
  }
  return bitmap.subarray(start, start + pixelBytes);
}

/**
 * Copy one 32x32 cell of a sprite out of a decoded sheet as top-down RGBA.
 * Cell (0, 0) is the sprite's bottom right one, as in a .dat. Transparent
 * pixels (no alpha, or the magenta key colour) become all zero. Returns
 * false when nothing is visible.
 */
export function copyCell(
  pixels: Uint8Array, sheet: CatalogSheet, spriteId: number, cellX: number, cellY: number, out: Uint8Array,
): boolean {
  const [width, height] = spriteCells(sheet);
  const index = spriteId - sheet.firstspriteid;
  const perRow = SHEET_SIZE / (width * CELL);
  const left = ((index % perRow) * width + width - 1 - cellX) * CELL;
  const top = (Math.floor(index / perRow) * height + height - 1 - cellY) * CELL;
  let visible = false;
  out.fill(0);
  for (let y = 0; y < CELL; y++) {
    let from = ((SHEET_SIZE - 1 - top - y) * SHEET_SIZE + left) * 4;
    let to = y * CELL * 4;
    for (let x = 0; x < CELL; x++, from += 4, to += 4) {
      const alpha = pixels[from + 3];
      if (alpha === 0 || (pixels[from] === 255 && pixels[from + 1] === 0 && pixels[from + 2] === 255)) continue;
      out[to] = pixels[from + 2];
      out[to + 1] = pixels[from + 1];
      out[to + 2] = pixels[from];
      out[to + 3] = alpha;
      visible = true;
    }
  }
  return visible;
}
