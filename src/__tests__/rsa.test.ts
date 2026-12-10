import { describe, it, expect, vi } from 'vitest';
import {
  otservRsaModulus,
  RSA_BLOCK_SIZE,
  rsaPublicExponent,
  bigIntToBytes,
  bytesToBigInt,
  modPow,
  rsaEncrypt,
} from '../lib/net/common/rsa';

// Throwaway 1024-bit key generated for these tests only (e = 65537). It is
// NOT the OpenTibia key; its private exponent exists purely so the test can
// decrypt what rsaEncrypt produced.
const TEST_N = BigInt(
  '0xbe1e5ee8cbda61228f832e2f54508a812b46cef344208b07c00958c1ad010662ada7669177a87358015b651308373a1c55604bb93c388cedcfc4cbcba61458f7eddbdcb4904f771f5a14d9082f50c752f464d8157d7bb58db3f4854da6a785c8f61d6572a81b018fc8646a72acdd7446dd3d1e2d1c37181e4409e30cbb09eb07',
);
const TEST_D = BigInt(
  '0x34fe8a3e21f4b176ccc22831913312288743a9942dbd5483c887d271ca23aafffe9fd6fb5d7b5b0b80f554eb4532ffc3be18a582f0c262a6377007ceb070a38b9cb0e365200edf752d335ca70d20564346b3fac9a14656c5544e771c20c1c2ecd9f7fa3abb18cee1c83537e413928996385cf0b56f438c4aaec55b4547415e01',
);

/** An OT-style login block: leading zero byte, then arbitrary content. */
function loginBlock(): Uint8Array {
  const block = new Uint8Array(RSA_BLOCK_SIZE).map((_, i) => (i * 37 + 11) & 0xff);
  block[0] = 0;
  return block;
}

function rsaDecrypt(block: Uint8Array, d: bigint, n: bigint): Uint8Array {
  return bigIntToBytes(modPow(bytesToBigInt(block), d, n), block.length);
}

describe('rsa', () => {
  it('modPow matches small known values', () => {
    expect(modPow(4n, 13n, 497n)).toBe(445n);
    expect(modPow(2n, 10n, 1000n)).toBe(24n);
    expect(modPow(5n, 0n, 7n)).toBe(1n);
    expect(modPow(5n, 3n, 1n)).toBe(0n);
  });

  it('round-trips a 128-byte block through a generated test key pair', () => {
    const block = loginBlock();
    const encrypted = rsaEncrypt(block, TEST_N);
    expect(encrypted).toHaveLength(RSA_BLOCK_SIZE);
    expect(encrypted).not.toEqual(block);
    expect(rsaDecrypt(encrypted, TEST_D, TEST_N)).toEqual(block);
  });

  it('is deterministic (no padding) and leaves its input untouched', () => {
    const block = loginBlock();
    const copy = block.slice();
    expect(rsaEncrypt(block, TEST_N)).toEqual(rsaEncrypt(block, TEST_N));
    expect(block).toEqual(copy);
  });

  it('keeps leading zero bytes in a short ciphertext value', () => {
    // m = 1 encrypts to 1 for any key: 127 zero bytes then 0x01.
    const block = new Uint8Array(RSA_BLOCK_SIZE);
    block[RSA_BLOCK_SIZE - 1] = 1;
    const out = rsaEncrypt(block, TEST_N);
    expect(out[RSA_BLOCK_SIZE - 1]).toBe(1);
    expect(out.subarray(0, RSA_BLOCK_SIZE - 1).every((b) => b === 0)).toBe(true);
  });

  it('rejects a block that is not below the modulus', () => {
    const block = new Uint8Array(RSA_BLOCK_SIZE).fill(0xff);
    expect(() => rsaEncrypt(block, TEST_N)).toThrow(/smaller than the modulus/);
  });

  it('ships the 1024-bit OpenTibia public key with e = 65537', () => {
    expect(rsaPublicExponent()).toBe(65537n);
    expect(otservRsaModulus().toString(2)).toHaveLength(1024);
    expect(otservRsaModulus().toString(16).slice(0, 16)).toBe('9b646903b45b07ac');
    expect(rsaEncrypt(loginBlock())).toHaveLength(RSA_BLOCK_SIZE);
  });
});

describe('7.6 profiles without BigInt', () => {
  it('load and build login packets without calling BigInt', async () => {
    // 7.6 never uses RSA, so nothing on its path may call BigInt, not even at
    // module load: createProtocol imports the 8.6 protocol and this module.
    const realBigInt = globalThis.BigInt;
    vi.resetModules();
    vi.stubGlobal('BigInt', () => {
      throw new Error('BigInt called on a 7.6 path');
    });
    try {
      const { resolveProtocolProfile, parseRsaModulus } = await import('../lib/net/createProtocol');
      expect(parseRsaModulus(undefined)).toBeUndefined();
      for (const version of ['760', '761']) {
        const protocol = resolveProtocolProfile(version).createGameProtocol();
        expect(protocol.login.buildLoginRequest('1', 'pw').length).toBeGreaterThan(0);
      }
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
    expect(globalThis.BigInt).toBe(realBigInt);
  });
});
