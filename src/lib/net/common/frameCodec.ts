import { adler32 } from './adler32';
import { xteaDecrypt, xteaEncrypt, type XteaKey } from './xtea';

/**
 * Transport framing of one OT connection. Every mode shares the outer
 * `U16 length` prefix (little-endian); what follows it depends on the mode:
 *
 * - `plain` (7.6 and earlier): the payload itself.
 * - `xtea-checksum` (8.3+): `U32 adler32` over the rest of the frame, then
 *   the body. Before encryption starts (the login packet, a server's first
 *   frame) the body is the plain payload. Once started, the body is XTEA
 *   ciphertext of `U16 innerLength, payload, padding to a multiple of 8`.
 */
export type FrameMode = 'plain' | 'xtea-checksum';

/** A frame that cannot be decoded (bad checksum, bad ciphertext size, bad inner length). */
export class FrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FrameError';
  }
}

/** Bytes backed by a plain ArrayBuffer, as WebSocket and InputPacket require. */
export type FrameBytes = Uint8Array<ArrayBuffer>;

export interface FrameCodec {
  readonly mode: FrameMode;
  /** True once XTEA is active; frames in both directions are then encrypted. */
  readonly encrypted: boolean;
  /** Wrap one payload into a complete wire frame, length prefix included. */
  encode(payload: Uint8Array): FrameBytes;
  /**
   * Unwrap one frame body (the bytes the length prefix announced) into the
   * packet payload. Throws FrameError when the frame cannot be trusted.
   * `body` must own its whole buffer; it may be decrypted in place. The
   * result also owns its whole buffer (offset 0), so `result.buffer` is
   * exactly the payload.
   */
  decode(body: FrameBytes): FrameBytes;
  /** Encrypt every later frame with `key`, both directions. */
  startEncryption(key: XteaKey): void;
}

const MAX_FRAME = 0xffff;

function withLengthPrefix(parts: Uint8Array[]): FrameBytes {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length > MAX_FRAME) throw new Error(`Frame of ${length} bytes exceeds the U16 length prefix`);
  const frame = new Uint8Array(2 + length);
  frame[0] = length & 0xff;
  frame[1] = length >> 8;
  let offset = 2;
  for (const part of parts) {
    frame.set(part, offset);
    offset += part.length;
  }
  return frame;
}

class PlainCodec implements FrameCodec {
  readonly mode = 'plain';
  readonly encrypted = false;

  encode(payload: Uint8Array): FrameBytes {
    return withLengthPrefix([payload]);
  }

  decode(body: FrameBytes): FrameBytes {
    return body;
  }

  startEncryption(): void {
    throw new Error("Frame mode 'plain' has no encryption; configure framing: 'xtea-checksum'");
  }
}

class XteaChecksumCodec implements FrameCodec {
  readonly mode = 'xtea-checksum';
  private key: XteaKey | null = null;

  get encrypted(): boolean {
    return this.key !== null;
  }

  startEncryption(key: XteaKey): void {
    this.key = key;
  }

  encode(payload: Uint8Array): FrameBytes {
    let body = payload;
    if (this.key) {
      const inner = new Uint8Array(2 + payload.length);
      inner[0] = payload.length & 0xff;
      inner[1] = payload.length >> 8;
      inner.set(payload, 2);
      // `inner` is ours, so xteaEncrypt may work in place; it zero-pads to
      // the block size.
      body = xteaEncrypt(inner, this.key);
    }
    const checksum = new Uint8Array(4);
    new DataView(checksum.buffer).setUint32(0, adler32(body), true);
    return withLengthPrefix([checksum, body]);
  }

  decode(body: FrameBytes): FrameBytes {
    if (body.length < 4) throw new FrameError(`Frame of ${body.length} bytes has no checksum`);
    const expected = new DataView(body.buffer, body.byteOffset, 4).getUint32(0, true);
    const rest = body.subarray(4);
    if (adler32(rest) !== expected) throw new FrameError('Frame checksum mismatch');
    if (!this.key) return rest.slice();

    if (rest.length < 8 || rest.length % 8 !== 0) {
      throw new FrameError(`Encrypted frame of ${rest.length} bytes is not whole XTEA blocks`);
    }
    xteaDecrypt(rest, this.key);
    const innerLength = rest[0] | (rest[1] << 8);
    if (innerLength > rest.length - 2) {
      throw new FrameError(`Inner length ${innerLength} exceeds the ${rest.length - 2}-byte frame`);
    }
    return rest.slice(2, 2 + innerLength);
  }
}

/** A fresh codec per connection: encryption state must not outlive its socket. */
export function createFrameCodec(mode: FrameMode): FrameCodec {
  switch (mode) {
    case 'plain':
      return new PlainCodec();
    case 'xtea-checksum':
      return new XteaChecksumCodec();
  }
}
