import { describe, it, expect } from 'vitest';
import { adler32 } from '../lib/net/common/adler32';
import { createFrameCodec, FrameError, type FrameBytes } from '../lib/net/common/frameCodec';
import { xteaDecrypt, type XteaKey } from '../lib/net/common/xtea';

const KEY: XteaKey = [0x01234567, 0x89abcdef, 0xfedcba98, 0x76543210];

/** Strip the outer U16 length the way Connection does, checking it matches. */
function body(frame: Uint8Array): FrameBytes {
  const length = frame[0] | (frame[1] << 8);
  expect(frame.length).toBe(2 + length);
  return frame.slice(2);
}

function payloadOf(size: number): Uint8Array {
  return new Uint8Array(size).map((_, i) => (i * 7 + 3) & 0xff);
}

describe("FrameCodec 'plain' (OT 7.6)", () => {
  it('frames a payload as U16 little-endian length + payload, nothing else', () => {
    const codec = createFrameCodec('plain');
    expect(Array.from(codec.encode(Uint8Array.of(0x0a, 0x0b, 0x0c)))).toEqual([3, 0, 0x0a, 0x0b, 0x0c]);
    const big = payloadOf(300);
    expect(Array.from(codec.encode(big))).toEqual([300 & 0xff, 300 >> 8, ...big]);
  });

  it('passes incoming bodies through untouched, even when a multiple of 8', () => {
    // Before the codec, Connection only decrypted when a key was set, which
    // 7.6 never did; 8-byte frames must keep arriving verbatim.
    const codec = createFrameCodec('plain');
    const eight = payloadOf(8) as FrameBytes;
    expect(codec.decode(eight.slice())).toEqual(eight);
    expect(codec.decode(new Uint8Array(0))).toEqual(new Uint8Array(0));
  });

  it('refuses to start encryption', () => {
    const codec = createFrameCodec('plain');
    expect(() => codec.startEncryption(KEY)).toThrow(/plain/);
    expect(codec.encrypted).toBe(false);
  });

  it('rejects payloads beyond the U16 length prefix', () => {
    expect(() => createFrameCodec('plain').encode(new Uint8Array(0x10000))).toThrow(/U16/);
  });
});

describe("FrameCodec 'xtea-checksum' (8.3+)", () => {
  it('before encryption: U16 length, U32 adler32 of the payload, plain payload', () => {
    const codec = createFrameCodec('xtea-checksum');
    const payload = Uint8Array.of(0x0a, 0x01, 0x02);
    const frame = codec.encode(payload);
    const sum = adler32(payload);
    expect(Array.from(frame)).toEqual([
      7, 0,
      sum & 0xff, (sum >>> 8) & 0xff, (sum >>> 16) & 0xff, sum >>> 24,
      0x0a, 0x01, 0x02,
    ]);
    expect(codec.decode(body(frame))).toEqual(payload);
  });

  it('after encryption: checksum covers ciphertext of inner length + payload + padding', () => {
    const codec = createFrameCodec('xtea-checksum');
    codec.startEncryption(KEY);
    expect(codec.encrypted).toBe(true);
    const payload = payloadOf(13);
    const frame = codec.encode(payload);
    const inner = body(frame);
    // 4 checksum bytes + 2 inner-length bytes + 13 payload rounded up to 16.
    expect(inner).toHaveLength(4 + 16);
    const view = new DataView(inner.buffer);
    expect(view.getUint32(0, true)).toBe(adler32(inner.subarray(4)));

    const plain = inner.slice(4);
    xteaDecrypt(plain, KEY);
    expect(plain[0] | (plain[1] << 8)).toBe(13);
    expect(plain.subarray(2, 15)).toEqual(payload);
    expect(Array.from(plain.subarray(15))).toEqual([0]);
  });

  it.each([0, 1, 6, 7, 8, 100, 1000])('round-trips a %i-byte payload in both states', (size) => {
    const payload = payloadOf(size);
    const sender = createFrameCodec('xtea-checksum');
    const receiver = createFrameCodec('xtea-checksum');
    expect(receiver.decode(body(sender.encode(payload)))).toEqual(payload);
    sender.startEncryption(KEY);
    receiver.startEncryption(KEY);
    expect(receiver.decode(body(sender.encode(payload)))).toEqual(payload);
  });

  it('never encrypts the caller payload in place', () => {
    const codec = createFrameCodec('xtea-checksum');
    codec.startEncryption(KEY);
    const payload = payloadOf(6); // 2 + 6 = 8: no padding copy needed
    const copy = payload.slice();
    codec.encode(payload);
    expect(payload).toEqual(copy);
  });

  it('rejects a frame whose checksum does not match', () => {
    const sender = createFrameCodec('xtea-checksum');
    const receiver = createFrameCodec('xtea-checksum');
    sender.startEncryption(KEY);
    receiver.startEncryption(KEY);
    const tampered = body(sender.encode(payloadOf(20)));
    tampered[tampered.length - 1] ^= 0x01;
    expect(() => receiver.decode(tampered)).toThrow(FrameError);
    expect(() => receiver.decode(tampered)).toThrow(/checksum mismatch/);
  });

  it('rejects a checksum mismatch before encryption starts too', () => {
    const tampered = body(createFrameCodec('xtea-checksum').encode(payloadOf(5)));
    tampered[0] ^= 0xff;
    expect(() => createFrameCodec('xtea-checksum').decode(tampered)).toThrow(/checksum mismatch/);
  });

  it('rejects frames too short for a checksum', () => {
    expect(() => createFrameCodec('xtea-checksum').decode(Uint8Array.of(1, 2, 3))).toThrow(FrameError);
  });

  it('rejects encrypted bodies that are not whole XTEA blocks', () => {
    const codec = createFrameCodec('xtea-checksum');
    codec.startEncryption(KEY);
    const rest = payloadOf(12);
    const frame = new Uint8Array(16) as FrameBytes;
    new DataView(frame.buffer).setUint32(0, adler32(rest), true);
    frame.set(rest, 4);
    expect(() => codec.decode(frame)).toThrow(/XTEA blocks/);
  });

  it('rejects an inner length larger than the decrypted body (wrong key)', () => {
    const sender = createFrameCodec('xtea-checksum');
    const receiver = createFrameCodec('xtea-checksum');
    sender.startEncryption(KEY);
    receiver.startEncryption([1, 2, 3, 4]);
    // The checksum covers ciphertext, so it passes; garbage plaintext must
    // still not be dispatched. Find a payload whose garbage length is out of
    // range (practically every one; loop keeps the test deterministic).
    let rejected = false;
    for (let size = 0; size < 32 && !rejected; size++) {
      try {
        receiver.decode(body(sender.encode(payloadOf(size))));
      } catch (e) {
        expect(e).toBeInstanceOf(FrameError);
        rejected = true;
      }
    }
    expect(rejected).toBe(true);
  });

  it('starts every codec unencrypted', () => {
    expect(createFrameCodec('xtea-checksum').encrypted).toBe(false);
  });
});
