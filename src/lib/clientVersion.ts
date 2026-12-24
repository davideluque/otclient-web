// Resolves the active client version ONCE: the protocol profile, the asset
// folder, the asset cache key and the .dat version all come from the same
// answer, so they can never disagree (issue #660).
//
// Resolution order (see net/profiles.ts selectProfileVersion):
//   1. ?version=<profile>    URL query string — on a running dev server
//                            ONLY (devServer.ts), where a known value wins
//                            over VITE_CLIENT_VERSION. Static builds ignore
//                            it, even ones built in development mode, so a
//                            shared or stale link can never load one
//                            profile's assets with another's .dat parser or
//                            protocol.
//   2. VITE_CLIENT_VERSION   build-time env (.env / .env.local)
//   3. '761'                 the Jamera profile
// Unknown values are skipped. Profile keys: '761' Jamera (default), '760'
// canonical 7.6 (Jamera rejects its login), '860' Tibia 8.60, '860-canary'
// Canary for 8.60 clients.

import { chosenSecondServer } from './secondServer';
import { isDevServer } from './devServer';
import { PROFILE_INFO, isKnownProfileVersion, selectProfileVersion } from './net/profiles';

export interface ClientVersion {
  /** Protocol profile key (a key of net/profiles.ts); see net/createProtocol.ts. */
  readonly profileVersion: string;
  /** Asset directory relative to the app base URL, e.g. 'assets/760'. */
  readonly assetsDir: string;
  /** Asset-set key ('760' for both 7.6 profiles): the asset cache key. */
  readonly assetKey: string;
  /** Version Tibia.dat is parsed as. */
  readonly datVersion: number;
}

/** Pure resolver: `search` is a location.search string, `allowUrlVersion` true only on dev servers. */
export function resolveClientVersionFrom(
  search: string,
  envVersion: string | undefined,
  allowUrlVersion: boolean,
): ClientVersion {
  const urlVersion = allowUrlVersion ? new URLSearchParams(search).get('version') : null;
  const profileVersion = selectProfileVersion(urlVersion, envVersion);
  const { assetsDir, datVersion } = PROFILE_INFO[profileVersion];
  return {
    profileVersion,
    assetsDir,
    assetKey: assetsDir.slice(assetsDir.lastIndexOf('/') + 1),
    datVersion,
  };
}

/** The profile of the page's own server, also while the second one is chosen. */
export function ownProfileVersion(): string {
  return selectProfileVersion(null, import.meta.env.VITE_CLIENT_VERSION as string | undefined);
}

/** The active client version for this page; safe outside a browser (no URL there). */
export function resolveClientVersion(): ClientVersion {
  return resolveClientVersionFrom(
    typeof window === 'undefined' ? '' : window.location.search,
    chosenSecondServer()?.profile ?? import.meta.env.VITE_CLIENT_VERSION as string | undefined,
    isDevServer(),
  );
}

const LEGACY_DEFAULT_KEY = '760';

/**
 * Asset cache keys written before #681 for the same asset set as `assetsDir`.
 * Back then the key was the raw `?version=` (in every build), else the raw
 * VITE_CLIENT_VERSION, else '760' — so a VITE_CLIENT_VERSION=761 build cached
 * its 7.6 assets under '761'. Only keys naming a profile on the same asset
 * set are returned (never another set's bundle), excluding the current key.
 */
export function legacyCacheKeysFrom(search: string, envVersion: string | undefined, current: ClientVersion): string[] {
  const oldKey = new URLSearchParams(search).get('version') || envVersion || LEGACY_DEFAULT_KEY;
  const profile = oldKey.trim();
  if (oldKey === current.assetKey || !isKnownProfileVersion(profile)) return [];
  return PROFILE_INFO[profile].assetsDir === current.assetsDir ? [oldKey] : [];
}

/** legacyCacheKeysFrom for this page. */
export function resolveLegacyCacheKeys(): string[] {
  return legacyCacheKeysFrom(
    typeof window === 'undefined' ? '' : window.location.search,
    import.meta.env.VITE_CLIENT_VERSION as string | undefined,
    resolveClientVersion(),
  );
}

/** Asset-set key (e.g. '760'): names the asset folder and the asset cache entry. */
export function resolveVersion(): string {
  return resolveClientVersion().assetKey;
}

/** Numeric .dat version (e.g. 760) for version-aware parsing. */
export function resolveVersionNumber(): number {
  return resolveClientVersion().datVersion;
}
