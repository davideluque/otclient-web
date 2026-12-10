import { describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { readGameChallenge } from '../../lib/net/8.6/loginProtocol';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { createFrameCodec, type FrameBytes } from '../../lib/net/common/frameCodec';
import type { XteaKey } from '../../lib/net/common/xtea';
import { bytes, packet, rsaDecryptBlock, TEST_RSA_MODULUS } from './fixtures';

const KEY: XteaKey = [0x01020304, 0xa0b0c0d0, 0xdeadbeef, 0x00000007];
const protocol = new GameProtocol({ rsaModulus: TEST_RSA_MODULUS });

/** Read the server's way: msg.get<...> little-endian over the decrypted block. */
function reader(block: Uint8Array): InputPacket {
  return new InputPacket(block.slice().buffer);
}

describe('8.6 login request (protocollogin.cpp:707-771)', () => {
  const sent = protocol.login.buildLoginRequest('tester', 'secret', KEY).toUint8Array();

  it('writes the plaintext header: 0x01, OS 2, version 860, dat/spr/pic signatures', () => {
    // :707-716 — u16 os, u16 version, 12 skipped signature bytes.
    expect(sent.length).toBe(1 + 2 + 2 + 12 + 128);
    const header = reader(sent.subarray(0, 17));
    expect(header.getU8()).toBe(0x01);
    expect(header.getU16()).toBe(2);
    expect(header.getU16()).toBe(860);
    expect([header.getU32(), header.getU32(), header.getU32()]).toEqual([0, 0, 0]);
  });

  it('carries 0, the XTEA key and the credentials in the RSA block (:720-771)', () => {
    const block = reader(rsaDecryptBlock(sent.subarray(17)));
    expect(block.getU8()).toBe(0); // Protocol::RSA_decrypt: first byte must be 0
    expect([block.getU32(), block.getU32(), block.getU32(), block.getU32()]).toEqual(KEY);
    expect(block.getString()).toBe('tester');
    expect(block.getString()).toBe('secret');
    // Rest is zero padding (no Astra/Fonticak marker, :777-799).
    expect([...block.getBytes(block.bytesLeft)].every((b) => b === 0)).toBe(true);
  });

  it('passes dat/spr/pic signatures from config', () => {
    const signed = new GameProtocol({ rsaModulus: TEST_RSA_MODULUS, datSignature: 1, sprSignature: 2, picSignature: 3 });
    const header = reader(signed.login.buildLoginRequest('a', 'b', KEY).toUint8Array().subarray(5, 17));
    expect([header.getU32(), header.getU32(), header.getU32()]).toEqual([1, 2, 3]);
  });

  it('refuses to build without a key or with credentials that overflow the block', () => {
    expect(() => protocol.login.buildLoginRequest('a', 'b')).toThrow(/XTEA/);
    expect(() => protocol.login.buildLoginRequest('a'.repeat(60), 'b'.repeat(60), KEY)).toThrow(/RSA block/);
  });
});

describe('8.6 game login (protocolgame.cpp:1127-1160)', () => {
  const challenge = { timestamp: 0x65f0a1b2, random: 0xc3 };
  const sent = protocol.login.buildGameLogin('tester', 'Trinity', 'secret', KEY, challenge).toUint8Array();

  it('writes 0x0A, OS 2, version 860 and no file signatures before the 128-byte RSA block', () => {
    expect(sent.length).toBe(1 + 2 + 2 + 128);
    const header = reader(sent.subarray(0, 5));
    expect(header.getU8()).toBe(0x0a);
    expect(header.getU16()).toBe(2);
    expect(header.getU16()).toBe(860);
  });

  it('carries key, gm flag, account, character, password and the echoed challenge', () => {
    const block = reader(rsaDecryptBlock(sent.subarray(5)));
    expect(block.getU8()).toBe(0);
    expect([block.getU32(), block.getU32(), block.getU32(), block.getU32()]).toEqual(KEY);
    expect(block.getU8()).toBe(0); // gamemaster flag, skipped by the server (:1150)
    expect(block.getString()).toBe('tester');
    expect(block.getString()).toBe('Trinity');
    expect(block.getString()).toBe('secret');
    expect(block.getU32()).toBe(challenge.timestamp); // :1152
    expect(block.getU8()).toBe(challenge.random); // :1153
    // No OTCv8 marker after the challenge (:1186-1188): only zero padding.
    expect([...block.getBytes(block.bytesLeft)].every((b) => b === 0)).toBe(true);
  });

  it('refuses to build without the challenge', () => {
    expect(() => protocol.login.buildGameLogin('a', 'b', 'c', KEY)).toThrow(/challenge/);
  });

  it('defaults to the well-known OTServ modulus', () => {
    // Without an override the block is encrypted for another key: the test
    // private key does not recover the plaintext prefix.
    const real = new GameProtocol().login.buildGameLogin('a', 'b', 'c', KEY, challenge).toUint8Array();
    const ours = rsaDecryptBlock(sent.subarray(5)).subarray(0, 17);
    expect(rsaDecryptBlock(real.subarray(5)).subarray(0, 17)).not.toEqual(ours);
  });
});

describe('8.6 game challenge (ProtocolGame::onConnect, protocolgame.cpp:1369-1394)', () => {
  // The exact frame onConnect writes: [u16 12][u32 adler over the last 8][u16 6][0x1F][u32 ts][u8 random].
  const payload = bytes((o) => { o.addU16(6); o.addU8(0x1f); o.addU32(1_700_000_000); o.addU8(0x5a); });

  it('decodes through the not-yet-encrypted xtea-checksum codec and reads timestamp + random', () => {
    const server = createFrameCodec('xtea-checksum');
    const frame = server.encode(payload);
    expect([...frame.subarray(0, 2)]).toEqual([12, 0]);
    const client = createFrameCodec('xtea-checksum');
    const decoded = client.decode(frame.slice(2) as FrameBytes);
    expect(readGameChallenge(new InputPacket(decoded.buffer))).toEqual({ timestamp: 1_700_000_000, random: 0x5a });
  });

  it('rejects frames that are not the challenge', () => {
    expect(readGameChallenge(packet((o) => { o.addU8(0x0a); o.addU32(1); o.addU16(50); o.addU8(0); }))).toBeNull();
    expect(readGameChallenge(packet((o) => { o.addU16(6); o.addU8(0x1e); o.addU32(1); o.addU8(2); }))).toBeNull();
  });
});

describe('8.6 login reply and game admission', () => {
  it('parses the plain 8.60 character list (protocollogin.cpp:454-580)', () => {
    const reply = packet((o) => {
      o.addU8(0x14); o.addString('1\nWelcome');
      o.addU8(0x64); o.addU8(1);
      o.addString('Trinity'); o.addString('Forgotten'); o.addBytes(Uint8Array.of(127, 0, 0, 1)); o.addU16(7172);
      o.addU16(0xffff);
    });
    expect(protocol.login.parseLoginResponse(reply)).toEqual({
      motd: '1\nWelcome',
      characters: [{ name: 'Trinity', worldName: 'Forgotten', worldIp: '127.0.0.1', worldPort: 7172 }],
      premiumDays: 0xffff,
    });
  });

  it('parses the login error 0x0A + string (protocollogin.cpp:424-430)', () => {
    const reply = packet((o) => { o.addU8(0x0a); o.addString('Account name or password is not correct.'); });
    const parsed = protocol.login.parseLoginResponse(reply);
    expect(protocol.login.isLoginError(parsed)).toBe(true);
  });

  it('reads the game refusal 0x14 (:1400-1407) and the waiting list 0x16 (:793-799)', () => {
    expect(protocol.login.readGameLoginRefusal(packet((o) => { o.addU8(0x14); o.addString('Only clients with protocol 8.60 allowed!'); })))
      .toBe('Only clients with protocol 8.60 allowed!');
    expect(protocol.login.readQueue?.(packet((o) => { o.addU8(0x16); o.addString('You are 3rd.'); o.addU8(20); })))
      .toEqual({ message: 'You are 3rd.', seconds: 20 });
    const appear = packet((o) => { o.addU8(0x0a); o.addU32(0x10000001); o.addU16(0x32); o.addU8(0); });
    expect(protocol.login.readQueue?.(appear)).toBeNull();
    expect(protocol.login.readGameLoginRefusal(appear)).toBeNull();
    expect(appear.bytesLeft).toBe(8);
  });
});
