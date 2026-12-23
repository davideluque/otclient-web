import { describe, expect, it } from 'vitest';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import {
  JAMERA_PROFILE_VERSION, isKnownProfileVersion, parseRsaModulus, resolveProtocolProfile, selectProfileVersion,
} from '../lib/net/createProtocol';
import { otservRsaModulus } from '../lib/net/common/rsa';

describe('resolveProtocolProfile', () => {
  it('resolves 760 to canonical 7.6 wire and its asset dir', () => {
    const profile = resolveProtocolProfile('760');
    expect(profile.version).toBe('760');
    expect(profile.assetsDir).toBe('assets/760');
    expect(profile.wireVersion).toBe(760);
    expect(profile.datVersion).toBe(760);
    expect(profile.accountKind).toBe('number');
    expect(profile.createGameProtocol().login.accountKind).toBe('number');
    expect(profile.createGameProtocol().config.clientVersion).toBe(760);
  });

  it('resolves 761 to the Jamera wire version on the 7.6 protocol', () => {
    const profile = resolveProtocolProfile('761');
    expect(profile.assetsDir).toBe('assets/760');
    expect(profile.wireVersion).toBe(761);
    const protocol = profile.createGameProtocol();
    expect(protocol.config.clientVersion).toBe(761);
    expect(protocol.config.version).toBe(760);
  });

  it('resolves 860 to the 8.6 protocol with name accounts and encrypted framing', () => {
    const profile = resolveProtocolProfile('860');
    expect(profile.assetsDir).toBe('assets/860');
    expect(profile.wireVersion).toBe(860);
    expect(profile.accountKind).toBe('name');
    const protocol = profile.createGameProtocol();
    expect(protocol.login.accountKind).toBe('name');
    expect(protocol.config).toMatchObject({
      version: 860, clientVersion: 860, useRSA: true, framing: 'xtea-checksum', gameChallenge: true,
    });
    expect(protocol.shop).toBeUndefined();
    expect(protocol.serverOpcodes.ShopOpen).toBeUndefined();
    expect(protocol.login.readGameChallenge).toBeTypeOf('function');
  });

  it('lets a clientVersion override win over the profile default', () => {
    const protocol = resolveProtocolProfile('761').createGameProtocol({ clientVersion: 760 });
    expect(protocol.config.clientVersion).toBe(760);
  });

  it('exposes ping and wire-skip registration through the protocol', () => {
    const protocol = resolveProtocolProfile('760').createGameProtocol();
    expect(protocol.clientOpcodes.Ping).toBe(0x1e);
    expect(typeof protocol.registerWireSkips).toBe('function');
  });

  describe('Jamera overlay', () => {
    const registeredOpcodes = (version: string): Set<number> => {
      const protocol = resolveProtocolProfile(version).createGameProtocol();
      const dispatcher = new PacketDispatcher();
      const seen = new Set<number>();
      const on = dispatcher.on.bind(dispatcher);
      dispatcher.on = (opcode, handler) => { seen.add(opcode); on(opcode, handler); };
      protocol.registerWireSkips(dispatcher);
      return seen;
    };

    it('canonical 760 has no shop, shop opcodes, login queue or their wire skips', () => {
      const protocol = resolveProtocolProfile('760').createGameProtocol();
      expect(protocol.shop).toBeUndefined();
      expect(protocol.serverOpcodes.ShopOpen).toBeUndefined();
      expect(protocol.login.readQueue).toBeUndefined();
      const seen = registeredOpcodes('760');
      for (const op of [0x7a, 0x7b, 0x7c, 0x16]) expect(seen.has(op)).toBe(false);
    });

    it('761 has the shop, its opcodes, the login queue and their wire skips', () => {
      const protocol = resolveProtocolProfile('761').createGameProtocol();
      expect(protocol.shop).toBeDefined();
      expect([protocol.serverOpcodes.ShopOpen, protocol.serverOpcodes.ShopGoods, protocol.serverOpcodes.ShopClose])
        .toEqual([0x7a, 0x7b, 0x7c]);
      expect(protocol.login.readQueue).toBeDefined();
      const seen = registeredOpcodes('761');
      for (const op of [0x7a, 0x7b, 0x7c, 0x16]) expect(seen.has(op)).toBe(true);
    });
  });

  it('throws a clear error for unknown versions', () => {
    expect(() => resolveProtocolProfile('1098')).toThrow(/Unsupported client version '1098'/);
    expect(() => resolveProtocolProfile('toString')).toThrow(/Unsupported/);
  });
});

describe('selectProfileVersion', () => {
  it('defaults to the Jamera profile without a URL or env version', () => {
    expect(JAMERA_PROFILE_VERSION).toBe('761');
    expect(selectProfileVersion(null, undefined)).toBe('761');
    expect(selectProfileVersion('', '')).toBe('761');
  });

  it('takes a known env version, and a known URL version over it', () => {
    expect(selectProfileVersion(null, '860')).toBe('860');
    expect(selectProfileVersion('760', '860')).toBe('760');
    expect(selectProfileVersion(' 860 ', undefined)).toBe('860');
  });

  it('ignores unknown versions, including inherited object keys', () => {
    expect(selectProfileVersion('1098', undefined)).toBe('761');
    expect(selectProfileVersion('toString', '860')).toBe('860');
    expect(selectProfileVersion('760x', 'constructor')).toBe('761');
    expect(isKnownProfileVersion('__proto__')).toBe(false);
  });
});

describe('parseRsaModulus', () => {
  it('accepts a 1024-bit modulus in decimal or 0x hex', () => {
    expect(parseRsaModulus(otservRsaModulus().toString())).toBe(otservRsaModulus());
    expect(parseRsaModulus('0x' + otservRsaModulus().toString(16))).toBe(otservRsaModulus());
  });

  it('rejects missing, malformed and wrong-size values', () => {
    expect(parseRsaModulus(undefined)).toBeUndefined();
    expect(parseRsaModulus('')).toBeUndefined();
    expect(parseRsaModulus('12abc')).toBeUndefined();
    expect(parseRsaModulus('-5')).toBeUndefined();
    expect(parseRsaModulus('65537')).toBeUndefined();
    expect(parseRsaModulus((otservRsaModulus() << 1n).toString())).toBeUndefined();
  });
});
