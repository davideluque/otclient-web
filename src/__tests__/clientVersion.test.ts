import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// isDevServer() needs import.meta.hot, which vitest never sets.
const devServer = vi.hoisted(() => ({ value: false }));
vi.mock('../lib/devServer', () => ({ isDevServer: () => devServer.value }));

import {
  legacyCacheKeysFrom, resolveClientVersion, resolveClientVersionFrom, resolveLegacyCacheKeys, resolveVersion, resolveVersionNumber,
} from '../lib/clientVersion';
import { isDevServer as realIsDevServer } from '../lib/devServer';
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

describe('legacyCacheKeysFrom', () => {
  it('returns the pre-#681 key when it named a profile on the same asset set', () => {
    const current = resolveClientVersionFrom('', '761', false);
    expect(legacyCacheKeysFrom('', '761', current)).toEqual(['761']);
    expect(legacyCacheKeysFrom('?version=761', undefined, resolveClientVersionFrom('', undefined, false))).toEqual(['761']);
  });

  it('returns nothing when the key is unchanged, unknown, or for another asset set', () => {
    expect(legacyCacheKeysFrom('', undefined, resolveClientVersionFrom('', undefined, false))).toEqual([]);
    expect(legacyCacheKeysFrom('', '760', resolveClientVersionFrom('', '760', false))).toEqual([]);
    expect(legacyCacheKeysFrom('?version=800', undefined, resolveClientVersionFrom('?version=800', undefined, false))).toEqual([]);
    expect(legacyCacheKeysFrom('?version=860', undefined, resolveClientVersionFrom('?version=860', undefined, false))).toEqual([]);
  });
});

describe('isDevServer', () => {
  it('is false without HMR even when DEV is true (a development-mode static build)', async () => {
    const actual = await vi.importActual<{ isDevServer: typeof realIsDevServer }>('../lib/devServer');
    vi.stubEnv('DEV', true);
    expect(import.meta.hot).toBeUndefined();
    expect(actual.isDevServer()).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe('resolveClientVersion', () => {
  beforeEach(() => {
    // Don't inherit VITE_CLIENT_VERSION from the shell running the tests.
    vi.stubEnv('VITE_CLIENT_VERSION', '');
    devServer.value = false;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads ?version= from the page URL only on a dev server', () => {
    vi.stubGlobal('window', { location: { search: '?version=860' } });
    devServer.value = true;
    expect(resolveClientVersion().profileVersion).toBe('860');
    expect(resolveVersion()).toBe('860');
    expect(resolveVersionNumber()).toBe(860);
    devServer.value = false;
    vi.stubEnv('DEV', true); // a static build made in development mode
    expect(resolveClientVersion().profileVersion).toBe('761');
    expect(resolveVersion()).toBe('760');
    expect(resolveVersionNumber()).toBe(760);
  });

  it('lets a known dev ?version= win over VITE_CLIENT_VERSION', () => {
    vi.stubGlobal('window', { location: { search: '?version=760' } });
    vi.stubEnv('VITE_CLIENT_VERSION', '860');
    devServer.value = true;
    expect(resolveClientVersion().profileVersion).toBe('760');
    devServer.value = false;
    expect(resolveClientVersion().profileVersion).toBe('860');
  });

  it('works without a window', () => {
    vi.stubGlobal('window', undefined);
    vi.stubEnv('VITE_CLIENT_VERSION', '860');
    expect(resolveClientVersion().assetsDir).toBe('assets/860');
    expect(resolveLegacyCacheKeys()).toEqual([]);
  });
});
