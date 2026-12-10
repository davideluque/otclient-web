import { describe, it, expect } from 'vitest';
import { adler32 } from '../lib/net/common/adler32';

const ascii = (s: string) => new TextEncoder().encode(s);

/** Byte-at-a-time reference: reduces on every step, so it cannot overflow. */
function naiveAdler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

describe('adler32', () => {
  it.each([
    ['', 0x00000001],
    ['a', 0x00620062],
    ['abc', 0x024d0127],
    ['Wikipedia', 0x11e60398],
    ['The quick brown fox jumps over the lazy dog', 0x5bdc0fda],
  ])('matches the standard vector for %j', (input, expected) => {
    expect(adler32(ascii(input))).toBe(expected);
  });

  it('stays exact past the deferred-modulo window (worst-case 0xff bytes)', () => {
    const data = new Uint8Array(100_000).fill(0xff);
    expect(adler32(data)).toBe(naiveAdler32(data));
  });

  it('returns an unsigned 32-bit value', () => {
    const data = new Uint8Array(4096).map((_, i) => (i * 131) & 0xff);
    const sum = adler32(data);
    expect(sum).toBe(naiveAdler32(data));
    expect(sum).toBeGreaterThanOrEqual(0);
    expect(sum).toBeLessThanOrEqual(0xffffffff);
  });

  it('checksums a subarray view, not its whole backing buffer', () => {
    const backing = ascii('xxWikipediayy');
    expect(adler32(backing.subarray(2, 11))).toBe(0x11e60398);
  });
});
