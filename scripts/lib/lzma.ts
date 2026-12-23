// Decoder for raw LZMA1 streams (no container). Node has no LZMA support.

const BIT_MODEL = 0x800;
const TOP = 0x1000000;

export interface LzmaProperties { lc: number; lp: number; pb: number }

export function lzmaProperties(byte: number): LzmaProperties {
  if (byte >= 9 * 5 * 5) throw new Error('Invalid LZMA properties');
  return { lc: byte % 9, lp: Math.floor(byte / 9) % 5, pb: Math.floor(byte / 45) };
}

const probabilities = (count: number) => new Uint16Array(count).fill(BIT_MODEL >> 1);

// Offsets inside one length coder: two choice bits, then the three trees.
const LEN_LOW = 2, LEN_MID = LEN_LOW + (16 << 3), LEN_HIGH = LEN_MID + (16 << 3), LEN_SIZE = LEN_HIGH + 256;

/** Decode until `size` bytes are out or the stream's end marker. */
export function decodeLzma(src: Uint8Array, start: number, { lc, lp, pb }: LzmaProperties, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = start + 5;
  if (at > src.length || src[start] !== 0) throw new Error('Invalid LZMA stream');
  let code = ((src[start + 1] << 24) | (src[start + 2] << 16) | (src[start + 3] << 8) | src[start + 4]) >>> 0;
  let range = 0xffffffff;

  const bit = (probs: Uint16Array, index: number): number => {
    const p = probs[index];
    const bound = (range >>> 11) * p;
    let result: number;
    if (code < bound) {
      range = bound;
      probs[index] = p + ((BIT_MODEL - p) >> 5);
      result = 0;
    } else {
      range -= bound;
      code -= bound;
      probs[index] = p - (p >> 5);
      result = 1;
    }
    if (range < TOP) {
      range = (range << 8) >>> 0;
      code = ((code << 8) | src[at++]) >>> 0;
    }
    return result;
  };
  const tree = (probs: Uint16Array, base: number, bits: number): number => {
    let node = 1;
    for (let i = 0; i < bits; i++) node = (node << 1) | bit(probs, base + node);
    return node - (1 << bits);
  };
  const reverseTree = (probs: Uint16Array, base: number, bits: number): number => {
    let node = 1, value = 0;
    for (let i = 0; i < bits; i++) {
      const b = bit(probs, base + node);
      node = (node << 1) | b;
      value |= b << i;
    }
    return value;
  };
  const direct = (bits: number): number => {
    let value = 0;
    for (let i = 0; i < bits; i++) {
      range >>>= 1;
      const b = code >= range ? 1 : 0;
      if (b) code -= range;
      value = (value << 1) | b;
      if (range < TOP) {
        range = (range << 8) >>> 0;
        code = ((code << 8) | src[at++]) >>> 0;
      }
    }
    return value >>> 0;
  };
  const length = (probs: Uint16Array, posState: number): number => {
    if (bit(probs, 0) === 0) return tree(probs, LEN_LOW + (posState << 3), 3);
    if (bit(probs, 1) === 0) return 8 + tree(probs, LEN_MID + (posState << 3), 3);
    return 16 + tree(probs, LEN_HIGH, 8);
  };

  const literals = probabilities(0x300 << (lc + lp));
  const isMatch = probabilities(12 << 4), isRep = probabilities(12), isRepG0 = probabilities(12);
  const isRepG1 = probabilities(12), isRepG2 = probabilities(12), isRep0Long = probabilities(12 << 4);
  const slots = probabilities(4 << 6), special = probabilities(1 + 128), align = probabilities(16);
  const matchLength = probabilities(LEN_SIZE), repLength = probabilities(LEN_SIZE);
  let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0, written = 0;

  while (written < size) {
    if (at > src.length + 4) throw new Error('Truncated LZMA stream');
    const posState = written & ((1 << pb) - 1);
    if (bit(isMatch, (state << 4) + posState) === 0) {
      const previous = written > 0 ? out[written - 1] : 0;
      const base = 0x300 * (((written & ((1 << lp) - 1)) << lc) + (previous >> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let matched = out[written - rep0 - 1];
        do {
          const matchBit = (matched >> 7) & 1;
          matched <<= 1;
          const b = bit(literals, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | b;
          if (matchBit !== b) break;
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) symbol = (symbol << 1) | bit(literals, base + symbol);
      out[written++] = symbol;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let count: number;
    if (bit(isRep, state) !== 0) {
      if (bit(isRepG0, state) === 0) {
        if (bit(isRep0Long, (state << 4) + posState) === 0) {
          state = state < 7 ? 9 : 11;
          if (rep0 >= written) throw new Error('Invalid LZMA distance');
          out[written] = out[written - rep0 - 1];
          written++;
          continue;
        }
      } else {
        let distance: number;
        if (bit(isRepG1, state) === 0) distance = rep1;
        else {
          if (bit(isRepG2, state) === 0) distance = rep2;
          else { distance = rep3; rep3 = rep2; }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = distance;
      }
      count = length(repLength, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2; rep2 = rep1; rep1 = rep0;
      count = length(matchLength, posState);
      state = state < 7 ? 7 : 10;
      const slot = tree(slots, Math.min(count, 3) << 6, 6);
      if (slot < 4) rep0 = slot;
      else {
        const bits = (slot >> 1) - 1;
        rep0 = ((2 | (slot & 1)) << bits) >>> 0;
        if (slot < 14) rep0 += reverseTree(special, rep0 - slot, bits);
        else rep0 = (rep0 + direct(bits - 4) * 16 + reverseTree(align, 0, 4)) >>> 0;
      }
      if (rep0 === 0xffffffff) return out.subarray(0, written);
    }
    if (rep0 >= written) throw new Error('Invalid LZMA distance');
    for (let end = Math.min(size, written + count + 2); written < end; written++) out[written] = out[written - rep0 - 1];
  }
  return out;
}
