import { describe, it, expect } from 'vitest';
import {
  buildLoginPacket,
  buildGameLoginPacket,
  parseLoginResponse,
  isLoginError,
  readGameLoginRefusal,
} from '../../lib/net/7.6/loginProtocol';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';

describe('buildLoginPacket', () => {
  it('produces canonical 7.6 login packet structure with 3 file signatures', () => {
    const pkt = buildLoginPacket('123456', 'testpass', 760, { dat: 0x11, spr: 0x22, pic: 0x33 });
    const inp = new InputPacket(pkt.toArrayBuffer());

    expect(inp.getU8()).toBe(0x01); // opcode
    expect(inp.getU16()).toBe(2);   // OS
    expect(inp.getU16()).toBe(760); // version

    // 3 file signatures (NOT a 4-U32 XTEA key — 7.6 has no XTEA)
    expect(inp.getU32()).toBe(0x11);
    expect(inp.getU32()).toBe(0x22);
    expect(inp.getU32()).toBe(0x33);

    // Account + password
    expect(inp.getU32()).toBe(123456);
    expect(inp.getString()).toBe('testpass');
  });

  it('defaults file signatures to zero when omitted', () => {
    const pkt = buildLoginPacket('1', 'pw');
    const inp = new InputPacket(pkt.toArrayBuffer());
    inp.skip(5); // opcode + OS + version
    expect(inp.getU32()).toBe(0);
    expect(inp.getU32()).toBe(0);
    expect(inp.getU32()).toBe(0);
  });
});

describe('buildGameLoginPacket', () => {
  it('produces canonical 7.6 game login packet with isSetGM byte', () => {
    const pkt = buildGameLoginPacket('123456', 'Player', 'pass', 760);
    const inp = new InputPacket(pkt.toArrayBuffer());

    expect(inp.getU8()).toBe(0x0a); // opcode
    expect(inp.getU16()).toBe(2);   // OS
    expect(inp.getU16()).toBe(760); // version

    // Single isSetGM byte (NOT a 4-U32 XTEA key — 7.6 has no XTEA)
    expect(inp.getU8()).toBe(0); // default: not GM

    // Credentials
    expect(inp.getU32()).toBe(123456);
    expect(inp.getString()).toBe('Player');
    expect(inp.getString()).toBe('pass');
  });

  it('sets isSetGM byte to 1 when requested', () => {
    const pkt = buildGameLoginPacket('1', 'GM Bruno', 'pw', 760, true);
    const inp = new InputPacket(pkt.toArrayBuffer());
    inp.skip(5); // opcode + OS + version
    expect(inp.getU8()).toBe(1);
  });
});

describe('parseLoginResponse', () => {
  it('parses login error', () => {
    const out = new OutputPacket();
    out.addU8(0x0a); // error opcode
    out.addString('Invalid account');

    const result = parseLoginResponse(new InputPacket(out.toArrayBuffer()));
    expect(isLoginError(result)).toBe(true);
    if (isLoginError(result)) {
      expect(result.message).toBe('Invalid account');
    }
  });

  it('parses character list with MOTD', () => {
    const out = new OutputPacket();
    out.addU8(0x14); // MOTD opcode
    out.addString('Welcome to Tibia!');
    out.addU8(0x64); // character list opcode

    // 2 characters
    out.addU8(2);

    // Character 1
    out.addString('Player1');
    out.addString('World1');
    out.addU8(127); out.addU8(0); out.addU8(0); out.addU8(1); // 127.0.0.1
    out.addU16(7172);

    // Character 2
    out.addString('Player2');
    out.addString('World1');
    out.addU8(192); out.addU8(168); out.addU8(1); out.addU8(100); // 192.168.1.100
    out.addU16(7172);

    out.addU16(30); // premium days

    const result = parseLoginResponse(new InputPacket(out.toArrayBuffer()));
    expect(isLoginError(result)).toBe(false);
    if (!isLoginError(result)) {
      expect(result.motd).toBe('Welcome to Tibia!');
      expect(result.characters).toHaveLength(2);
      expect(result.characters[0].name).toBe('Player1');
      expect(result.characters[0].worldIp).toBe('127.0.0.1');
      expect(result.characters[1].name).toBe('Player2');
      expect(result.characters[1].worldIp).toBe('192.168.1.100');
      expect(result.premiumDays).toBe(30);
    }
  });

  it('parses character list without MOTD', () => {
    const out = new OutputPacket();
    out.addU8(0x64); // character list opcode (no MOTD)
    out.addU8(1);

    out.addString('Solo');
    out.addString('TestWorld');
    out.addU8(10); out.addU8(0); out.addU8(0); out.addU8(1);
    out.addU16(7172);

    out.addU16(0);

    const result = parseLoginResponse(new InputPacket(out.toArrayBuffer()));
    expect(isLoginError(result)).toBe(false);
    if (!isLoginError(result)) {
      expect(result.motd).toBeUndefined();
      expect(result.characters).toHaveLength(1);
      expect(result.characters[0].name).toBe('Solo');
      expect(result.premiumDays).toBe(0);
    }
  });
});

describe('readGameLoginRefusal', () => {
  it('reads the reason Protocol76::disconnectClient(0x14, …) sends', () => {
    const out = new OutputPacket();
    out.addU8(0x14);
    out.addString('You may only login with one character per account.');
    const inp = new InputPacket(out.toArrayBuffer());

    expect(readGameLoginRefusal(inp)).toBe('You may only login with one character per account.');
    expect(inp.bytesLeft).toBe(0);
  });

  it('leaves a SelfAppear frame (0x0a) untouched', () => {
    const out = new OutputPacket();
    out.addU8(0x0a);
    out.addU32(0x10000001);
    const inp = new InputPacket(out.toArrayBuffer());

    expect(readGameLoginRefusal(inp)).toBeNull();
    expect(inp.position).toBe(0);
  });

  it('returns null for an empty frame', () => {
    expect(readGameLoginRefusal(new InputPacket(new ArrayBuffer(0)))).toBeNull();
  });
});

describe('7.6 account as string', () => {
  it('encodes login request bytes exactly as the numeric account did', () => {
    const bytes = Array.from(buildLoginPacket('123456', 'pw', 761, { dat: 1, spr: 2, pic: 3 }).toUint8Array());
    expect(bytes).toEqual([
      0x01, 2, 0, 0xf9, 0x02, // opcode, OS 2, version 761
      1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, // signatures
      0x40, 0xe2, 0x01, 0x00, // account 123456 as U32 LE
      2, 0, 0x70, 0x77, // "pw"
    ]);
  });

  it('encodes game login bytes exactly as the numeric account did', () => {
    const bytes = Array.from(buildGameLoginPacket('4294967295', 'Al', 'pw', 761).toUint8Array());
    expect(bytes).toEqual([
      0x0a, 2, 0, 0xf9, 0x02, 0, // opcode, OS, version, isSetGM
      0xff, 0xff, 0xff, 0xff,
      2, 0, 0x41, 0x6c,
      2, 0, 0x70, 0x77,
    ]);
  });

  it('rejects accounts that are not a decimal U32', () => {
    for (const bad of ['', 'abc', '-1', '1.5', '4294967296', '1e3', ' 7']) {
      expect(() => buildLoginPacket(bad, 'pw')).toThrow(/account/);
    }
  });
});
