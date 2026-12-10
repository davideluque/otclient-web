/**
 * Adler-32 checksum (RFC 1950), as used by Tibia 8.3+ frames: the U32 that
 * follows the frame's length prefix is the Adler-32 of every byte after it.
 */

const MOD_ADLER = 65521;
/**
 * Largest n such that 255·n·(n+1)/2 + (n+1)·(MOD_ADLER−1) fits in 2^32 − 1;
 * the sums can run that many bytes before they must be reduced.
 */
const NMAX = 5552;

export function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  let i = 0;
  while (i < data.length) {
    const end = Math.min(i + NMAX, data.length);
    for (; i < end; i++) {
      a += data[i];
      b += a;
    }
    a %= MOD_ADLER;
    b %= MOD_ADLER;
  }
  return ((b << 16) | a) >>> 0;
}
