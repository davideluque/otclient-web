import { describe, expect, it } from 'vitest';
import { resolveProtocolProfile } from '../lib/net/createProtocol';

describe('resolveProtocolProfile', () => {
  it('resolves 760 to canonical 7.6 wire and its asset dir', () => {
    const profile = resolveProtocolProfile('760');
    expect(profile.version).toBe('760');
    expect(profile.assetsDir).toBe('assets/760');
    expect(profile.wireVersion).toBe(760);
    expect(profile.createGameProtocol().config.clientVersion).toBe(760);
  });

  it('resolves 761 to the Jamera wire version on the 7.6 protocol', () => {
    const profile = resolveProtocolProfile('761');
    expect(profile.assetsDir).toBe('assets/761');
    expect(profile.wireVersion).toBe(761);
    const protocol = profile.createGameProtocol();
    expect(protocol.config.clientVersion).toBe(761);
    expect(protocol.config.version).toBe(760);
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

  it('throws a clear error for unknown versions', () => {
    expect(() => resolveProtocolProfile('860')).toThrow(/Unsupported client version '860'/);
    expect(() => resolveProtocolProfile('toString')).toThrow(/Unsupported/);
  });
});
