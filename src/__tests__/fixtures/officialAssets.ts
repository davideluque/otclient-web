// Builds tiny files in the official client's format from generated pixels:
// protobuf appearances, LZMA-compressed 384x384 bitmaps and their catalog.

/** Literal-only LZMA1 encoder (lc=3, lp=0, pb=2): larger than real output, but a valid stream. */
function encodeLzma(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let low = 0, range = 0xffffffff, cache = 0, pending = 1;
  const shiftLow = () => {
    if (low < 0xff000000 || low > 0xffffffff) {
      const carry = low > 0xffffffff ? 1 : 0;
      for (let byte = cache; pending > 0; pending--, byte = 0xff) out.push((byte + carry) & 0xff);
      cache = Math.floor(low / 0x1000000) & 0xff;
    }
    pending++;
    low = (low % 0x1000000) * 256;
  };
  const bit = (probs: Uint16Array, index: number, value: number) => {
    const bound = (range >>> 11) * probs[index];
    if (value === 0) {
      range = bound;
      probs[index] += (0x800 - probs[index]) >> 5;
    } else {
      low += bound;
      range -= bound;
      probs[index] -= probs[index] >> 5;
    }
    while (range < 0x1000000) {
      range = (range * 256) >>> 0;
      shiftLow();
    }
  };
  const isMatch = new Uint16Array(4).fill(0x400);
  const literals = new Uint16Array(0x300 << 3).fill(0x400);
  data.forEach((byte, at) => {
    bit(isMatch, at & 3, 0);
    const base = 0x300 * ((at > 0 ? data[at - 1] : 0) >> 5);
    for (let symbol = 1, i = 7; i >= 0; i--) {
      const b = (byte >> i) & 1;
      bit(literals, base + symbol, b);
      symbol = (symbol << 1) | b;
    }
  });
  // End marker: a new match of the shortest length at distance 2^32 - 1.
  const fresh = () => new Uint16Array(64).fill(0x400);
  bit(isMatch, data.length & 3, 1);
  bit(fresh(), 0, 0); // not a repeat
  bit(fresh(), 0, 0); // low length range
  const lengthTree = fresh();
  for (let i = 0; i < 3; i++) bit(lengthTree, 1 << i, 0);
  const slotTree = fresh();
  for (let i = 0, symbol = 1; i < 6; i++, symbol = symbol * 2 + 1) bit(slotTree, symbol, 1);
  for (let i = 0; i < 26; i++) {
    range >>>= 1;
    low += range;
    while (range < 0x1000000) {
      range = (range * 256) >>> 0;
      shiftLow();
    }
  }
  const alignTree = fresh();
  for (let i = 0, symbol = 1; i < 4; i++, symbol = symbol * 2 + 1) bit(alignTree, symbol, 1);
  for (let i = 0; i < 5; i++) shiftLow();
  return Uint8Array.from(out);
}

const SIDE = 384;

export type Paint = (x: number, y: number) => readonly [r: number, g: number, b: number, a?: number] | null;

/** One compressed sheet; `paint` gets top-down sheet coordinates. */
export function officialSheet(paint: Paint): Uint8Array {
  // A header larger than usual (122 bytes), as the official files have.
  const headerBytes = 122;
  const bitmap = new Uint8Array(headerBytes + SIDE * SIDE * 4);
  const view = new DataView(bitmap.buffer);
  bitmap.set([0x42, 0x4d]);
  view.setUint32(10, headerBytes, true);
  view.setInt32(18, SIDE, true);
  view.setInt32(22, SIDE, true);
  view.setUint16(28, 32, true);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    // Transparent pixels are the magenta key colour without alpha.
    const [r, g, b, a = 255] = paint(x, y) ?? [255, 0, 255, 0];
    bitmap.set([b, g, r, a], headerBytes + ((SIDE - 1 - y) * SIDE + x) * 4);
  }
  const data = encodeLzma(bitmap);
  return Uint8Array.from([0, 0, 0, 0x70, 1, 2, 3, 4, 0x80, 1, 0x5d, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, ...data]);
}

function varint(value: number): number[] {
  // Negative numbers are ten bytes long in protobuf.
  if (value < 0) return [0x80 | (value & 0x7f), ...Array.from({ length: 8 }, () => 0xff), 1];
  const out: number[] = [];
  for (; value > 0x7f; value = Math.floor(value / 128)) out.push((value & 0x7f) | 0x80);
  return [...out, value];
}

export type Field = readonly [number: number, value: number | number[]];

/** A protobuf message; arrays are length-delimited contents. */
export function message(...fields: Field[]): number[] {
  return fields.flatMap(([number, value]) => typeof value === 'number'
    ? [...varint(number * 8), ...varint(value)]
    : [...varint(number * 8 + 2), ...varint(value.length), ...value]);
}

export interface SpriteInfo {
  kind?: number;
  patternX?: number;
  layers?: number;
  spriteIds: number[];
  /** Phase durations; sprite ids then hold every phase. */
  phases?: Array<[number, number]>;
  loopType?: number;
}

export function appearance(id: number, groups: SpriteInfo[], flags: Field[] = []): number[] {
  return message(
    [1, id],
    ...groups.map(({ kind = 2, patternX = 1, layers = 1, spriteIds, phases, loopType = 0 }): Field => [2, message(
      [1, kind],
      [3, message(
        [1, patternX], [2, 1], [3, 1], [4, layers],
        ...spriteIds.map((sprite): Field => [5, sprite]),
        ...phases ? [[6, message([1, 0], [2, 1], [4, loopType],
          ...phases.map(([min, max]): Field => [6, message([1, min], [2, max])]))] as Field] : [],
      )],
    )]),
    [3, message(...flags)],
  );
}
