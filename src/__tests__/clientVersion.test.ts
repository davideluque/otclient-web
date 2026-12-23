import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveClientVersion, resolveClientVersionFrom, resolveVersion, resolveVersionNumber } from '../lib/clientVersion';
import { datAttrRemap } from '../lib/dat';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import { PROFILE_INFO } from '../lib/net/profiles';

describe('resolveClientVersionFrom', () => {
  it('defaults to the Jamera profile on the 7.6 asset set', () => {
    for (const dev of [true, false]) {
      expect(resolveClientVersionFrom('', undefined, dev)).toEqual({
        profileVersion: '761', assetsDir: 'assets/760', assetKey: '760', datVersion: 760,
      });
    }
  });

  it('ignores ?version= in a production build, so assets and protocol cannot disagree (#660)', () => {
    const v = resolveClientVersionFrom('?version=800', undefined, false);
    expect(v).toEqual({ profileVersion: '761', assetsDir: 'assets/760', assetKey: '760', datVersion: 760 });
    // The .dat version the assets are parsed with is one the parser accepts.
    expect(() => datAttrRemap(v.datVersion)).not.toThrow();
    expect(resolveClientVersionFrom('?version=860', undefined, false).profileVersion).toBe('761');
    expect(resolveClientVersionFrom('?version=860', '760', false).profileVersion).toBe('760');
  });

  it('honours a known ?version= on dev servers, and skips unknown ones', () => {
    expect(resolveClientVersionFrom('?version=860', undefined, true)).toEqual({
      profileVersion: '860', assetsDir: 'assets/860', assetKey: '860', datVersion: 860,
    });
    expect(resolveClientVersionFrom('?version=800', '860', true).profileVersion).toBe('860');
    expect(resolveClientVersionFrom('?version=800', undefined, true).datVersion).toBe(760);
  });

  it('keeps both 7.6 profiles on the 7.6 assets and .dat, whatever the wire version', () => {
    expect(resolveClientVersionFrom('', '760', false)).toEqual({
      profileVersion: '760', assetsDir: 'assets/760', assetKey: '760', datVersion: 760,
    });
    expect(resolveClientVersionFrom('?version=761', '760', true).profileVersion).toBe('761');
  });

  it('agrees with the protocol profile for every known version', () => {
    for (const version of Object.keys(PROFILE_INFO)) {
      const v = resolveClientVersionFrom('', version, false);
      const profile = resolveProtocolProfile(v.profileVersion);
      expect(v.assetsDir).toBe(profile.assetsDir);
      expect(v.datVersion).toBe(profile.datVersion);
      expect(() => datAttrRemap(v.datVersion)).not.toThrow();
    }
  });
});

describe('resolveClientVersion', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads ?version= from the page URL only on dev servers', () => {
    vi.stubGlobal('window', { location: { search: '?version=860' } });
    vi.stubEnv('DEV', true);
    expect(resolveClientVersion().profileVersion).toBe('860');
    expect(resolveVersion()).toBe('860');
    expect(resolveVersionNumber()).toBe(860);
    vi.stubEnv('DEV', false);
    expect(resolveClientVersion().profileVersion).toBe('761');
    expect(resolveVersion()).toBe('760');
    expect(resolveVersionNumber()).toBe(760);
  });

  it('works without a window', () => {
    vi.stubGlobal('window', undefined);
    vi.stubEnv('VITE_CLIENT_VERSION', '860');
    expect(resolveClientVersion().assetsDir).toBe('assets/860');
  });
});
