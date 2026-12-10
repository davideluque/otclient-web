/**
 * Raw ("textbook") RSA as used by OT login packets from Tibia 7.7 on: the
 * client encrypts one 128-byte block holding the XTEA key and credentials
 * with the server's public key. No padding scheme — the block's first byte
 * is zero by protocol convention, which keeps the message below the modulus.
 *
 * The TV bundle must parse as ES2019 (scripts/tv-bundle.mjs), which has no
 * BigInt literal syntax, so this file writes `BigInt(n)` instead of `1n`.
 * Nothing here calls BigInt at module load: 7.6 profiles import this module
 * through createProtocol but never touch RSA, so they never need BigInt.
 */

/** Public exponent shared by every OT server. */
export function rsaPublicExponent(): bigint {
  return BigInt(65537);
}

/** Size in bytes of one RSA block for a 1024-bit modulus. */
export const RSA_BLOCK_SIZE = 128;

const OTSERV_RSA_MODULUS_DECIMAL =
  '109120132967399429278860960508995541528237502902798129123468757937266291492576446330739696001110603907230888610072655818825358503429057592827629436413108566029093628212635953836686562675849720620786279431090218017681061521755056710823876476444260558147179707119674283982419152118103759076030616683978566631413';
let otservModulus: bigint | undefined;

/**
 * The well-known OpenTibia public modulus (OTServ/TFS/OTClient default,
 * 1024-bit). Servers built from those sources accept it unless the operator
 * rotated the key; a server with its own key passes `rsaModulus` in config.
 */
export function otservRsaModulus(): bigint {
  otservModulus ??= BigInt(OTSERV_RSA_MODULUS_DECIMAL);
  return otservModulus;
}

/** `base^exp mod mod` by square-and-multiply. */
export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  const zero = BigInt(0);
  const one = BigInt(1);
  if (mod === one) return zero;
  let result = one;
  let b = base % mod;
  let e = exp;
  while (e > zero) {
    if ((e & one) !== zero) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= one;
  }
  return result;
}

export function bytesToBigInt(bytes: Uint8Array): bigint {
  const eight = BigInt(8);
  let n = BigInt(0);
  for (const byte of bytes) n = (n << eight) | BigInt(byte);
  return n;
}

export function bigIntToBytes(n: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  const eight = BigInt(8);
  const lowByte = BigInt(0xff);
  let rest = n;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(rest & lowByte);
    rest >>= eight;
  }
  if (rest !== BigInt(0)) throw new Error(`RSA: value does not fit in ${length} bytes`);
  return out;
}

/**
 * Encrypt one block: returns `block^e mod n` as a big-endian byte array of
 * the same length as `block` (the input is not modified). The block is read
 * big-endian, exactly as OpenSSL/GMP-based OT servers decode it.
 */
export function rsaEncrypt(
  block: Uint8Array,
  modulus: bigint = otservRsaModulus(),
  exponent: bigint = rsaPublicExponent(),
): Uint8Array {
  const m = bytesToBigInt(block);
  if (m >= modulus) {
    throw new Error('RSA: block is not smaller than the modulus (its first byte must be 0)');
  }
  return bigIntToBytes(modPow(m, exponent, modulus), block.length);
}
