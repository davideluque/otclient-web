// Writes .dat style files from plain descriptions, for the converter, the
// placeholder generator and tests. Shares no code with the parser it feeds.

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

export interface AnimationSpec {
  async: boolean;
  loopCount: number;
  startPhase: number;
  /** One [min, max] duration in ms per phase. */
  durations: Array<[number, number]>;
}

export interface GroupSpec {
  /** Frame-group type byte: 0 idle (default), 1 walking. */
  type?: number;
  width?: number;
  height?: number;
  layers?: number;
  patternX?: number;
  patternY?: number;
  patternZ?: number;
  phases?: number;
  animation?: AnimationSpec;
  spriteIds: ArrayLike<number>;
}

export interface ThingSpec {
  /** Raw attribute bytes, without the 0xff terminator. */
  attrs?: ArrayLike<number>;
  groups: GroupSpec[];
}

export interface DatSpec {
  signature?: number;
  items: ThingSpec[];
  creatures?: ThingSpec[];
  effects?: ThingSpec[];
  missiles?: ThingSpec[];
  /**
   * The things layout of docs/assets-860.md: 4-byte sprite ids, creature
   * frame groups and animation timing. Otherwise a plain 7.6/8.60 .dat.
   */
  web?: boolean;
}

export function writeDat(spec: DatSpec): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  const { items, creatures = [], effects = [], missiles = [] } = spec;
  out.u32(spec.signature ?? 0).u16(99 + items.length).u16(creatures.length).u16(effects.length).u16(missiles.length);

  const group = (g: GroupSpec) => {
    const { width = 1, height = 1, layers = 1, patternX = 1, patternY = 1, patternZ = 1, phases = 1 } = g;
    if (g.spriteIds.length !== width * height * layers * patternX * patternY * patternZ * phases) {
      throw new Error(`Group declares other dimensions than its ${g.spriteIds.length} sprite ids`);
    }
    out.u8(width).u8(height);
    if (width > 1 || height > 1) out.u8(Math.max(width, height) * 32);
    out.u8(layers).u8(patternX).u8(patternY).u8(patternZ).u8(phases);
    if (spec.web && phases > 1) {
      const animation = g.animation ?? {
        async: false, loopCount: 0, startPhase: 0,
        durations: Array.from({ length: phases }, (): [number, number] => [500, 500]),
      };
      // The file's byte is 0 for asynchronous animations.
      out.u8(animation.async ? 0 : 1).u32(animation.loopCount).u8(animation.startPhase & 0xff);
      for (const [min, max] of animation.durations) out.u32(min).u32(max);
    }
    for (let i = 0; i < g.spriteIds.length; i++) {
      if (spec.web) out.u32(g.spriteIds[i]);
      else out.u16(g.spriteIds[i]);
    }
  };
  const things = (list: ThingSpec[], grouped: boolean) => {
    for (const thing of list) {
      out.raw(thing.attrs ?? []).u8(0xff);
      if (grouped) {
        out.u8(thing.groups.length);
        thing.groups.forEach((g) => { out.u8(g.type ?? 0); group(g); });
      } else {
        group(thing.groups[0]);
      }
    }
  };
  things(items, false);
  things(creatures, spec.web ?? false);
  things(effects, false);
  things(missiles, false);
  return out.finish();
}
