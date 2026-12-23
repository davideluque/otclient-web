// Writes Tibia.dat / Tibia.spr files from plain descriptions. Used by the
// placeholder generator and by tests, so parsers are checked against bytes
// produced by separate code. No Node APIs, so tests can import it anywhere.

const SPRITE_PIXELS = 32 * 32;

export class ByteWriter {
  private bytes = new Uint8Array(1 << 16);
  length = 0;

  private reserve(count: number): void {
    if (this.length + count <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + count));
    grown.set(this.bytes);
    this.bytes = grown;
  }
  u8(value: number): this { this.reserve(1); this.bytes[this.length++] = value; return this; }
  u16(value: number): this { return this.u8(value & 0xff).u8((value >>> 8) & 0xff); }
  u32(value: number): this { return this.u16(value & 0xffff).u16(value >>> 16); }
  raw(values: ArrayLike<number>): this {
    this.reserve(values.length);
    this.bytes.set(values, this.length);
    this.length += values.length;
    return this;
  }
  finish(): Uint8Array<ArrayBuffer> { return this.bytes.slice(0, this.length); }
}

export interface ThingSpec {
  /** Raw attribute bytes, without the 0xff terminator. */
  attrs?: ArrayLike<number>;
  width?: number;
  height?: number;
  layers?: number;
  patternX?: number;
  patternY?: number;
  patternZ?: number;
  phases?: number;
  spriteIds: ArrayLike<number>;
}

export interface DatSpec {
  signature?: number;
  items: ThingSpec[];
  creatures?: ThingSpec[];
  effects?: ThingSpec[];
  missiles?: ThingSpec[];
}

export function writeDat(spec: DatSpec): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  const { items, creatures = [], effects = [], missiles = [] } = spec;
  out.u32(spec.signature ?? 0).u16(99 + items.length).u16(creatures.length).u16(effects.length).u16(missiles.length);

  for (const thing of [...items, ...creatures, ...effects, ...missiles]) {
    const { width = 1, height = 1, layers = 1, patternX = 1, patternY = 1, patternZ = 1, phases = 1 } = thing;
    if (thing.spriteIds.length !== width * height * layers * patternX * patternY * patternZ * phases) {
      throw new Error(`Thing declares other dimensions than its ${thing.spriteIds.length} sprite ids`);
    }
    out.raw(thing.attrs ?? []).u8(0xff).u8(width).u8(height);
    if (width > 1 || height > 1) out.u8(Math.max(width, height) * 32);
    out.u8(layers).u8(patternX).u8(patternY).u8(patternZ).u8(phases);
    for (let i = 0; i < thing.spriteIds.length; i++) out.u16(thing.spriteIds[i]);
  }
  return out.finish();
}

export interface SprSpec {
  signature?: number;
  /** 32x32 RGBA blocks in sprite-id order (id 1 first); null is an empty sprite. */
  sprites: Array<Uint8Array | null>;
}

export function writeSpr(spec: SprSpec): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  const count = spec.sprites.length;
  out.u32(spec.signature ?? 0).u16(count);
  const encoded = spec.sprites.map((rgba) => rgba && encodeSprite(rgba));
  let offset = out.length + count * 4;
  for (const bytes of encoded) {
    out.u32(bytes ? offset : 0);
    offset += bytes?.length ?? 0;
  }
  for (const bytes of encoded) if (bytes) out.raw(bytes);
  return out.finish();
}

function encodeSprite(rgba: Uint8Array): Uint8Array {
  const runs = new ByteWriter();
  let pixel = 0;
  while (pixel < SPRITE_PIXELS) {
    let start = pixel;
    while (start < SPRITE_PIXELS && rgba[start * 4 + 3] === 0) start++;
    if (start === SPRITE_PIXELS) break;
    let end = start;
    while (end < SPRITE_PIXELS && rgba[end * 4 + 3] !== 0) end++;
    runs.u16(start - pixel).u16(end - start);
    for (let i = start; i < end; i++) runs.raw(rgba.subarray(i * 4, i * 4 + 3));
    pixel = end;
  }
  const data = runs.finish();
  return new ByteWriter().u8(0xff).u8(0).u8(0xff).u16(data.length).raw(data).finish();
}
