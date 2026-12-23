// Optional auto-loader: if public/assets/<version>/manifest.json exists,
// fetches the four files it lists instead of showing the upload UI. Silent
// fallback on any miss. Remove by deleting this file + its two lines in
// main.ts. The asset folder comes from clientVersion.ts (the same resolution
// that picks the protocol profile and the .dat version).
//
// Also checks the IndexedDB cache (assetCache.ts) before hitting the
// network — this is what makes the installed PWA boot instantly and work
// offline once the assets have been seen at least once.

import { AssetParseError, identifyAsset } from './assetParseError';
import { debugConsole } from './debugConsole';
import type { CompleteLoadedFiles } from './fileLoader';
import { resolveClientVersion, resolveLegacyCacheKeys } from './clientVersion';
import { cacheAvailable, clearCached, consumeEvictionNotice, getCached, putCached } from './assetCache';

export type FileKey = keyof CompleteLoadedFiles;

interface Manifest<K extends FileKey = FileKey> {
  files: Record<K, string> & { roles?: string };
}

const FILE_KEYS: readonly FileKey[] = ['dat', 'spr', 'otb', 'otbm'] as const;

function isValidManifest<K extends FileKey>(
  value: unknown,
  fileKeys: readonly K[],
): value is Manifest<K> {
  if (!value || typeof value !== 'object') return false;
  const files = (value as { files?: unknown }).files;
  if (!files || typeof files !== 'object') return false;
  return fileKeys.every(k => typeof (files as Record<string, unknown>)[k] === 'string');
}

function baseForDir(assetsDir: string): string {
  // Prefixed with import.meta.env.BASE_URL so subpath deploys still resolve.
  return `${import.meta.env.BASE_URL}${assetsDir}`;
}

// 'evicted': we cached a bundle before but the browser dropped it (disk
// pressure). 'unavailable': this browser/mode has no IndexedDB, so offline
// play can never work. Both are informational — boot continues regardless.
export type CacheNotice = 'evicted' | 'unavailable';

export interface AutoloadOptions {
  onStatus: (msg: string, isError?: boolean) => void;
  addFileToList: (name: string) => void;
  // fromCache lets the boot path skip re-writing a bundle that was just
  // read out of the asset cache.
  startApp: (files: CompleteLoadedFiles, fromCache?: boolean) => Promise<void>;
  onCacheNotice?: (notice: CacheNotice) => void;
}

export interface SelectedAutoloadOptions<K extends FileKey> {
  onStatus: (msg: string, isError?: boolean) => void;
  addFileToList: (name: string) => void;
  /** `roles` is the optional item-roles JSON (npm run assets:roles), when the manifest lists one. */
  startApp: (files: Pick<CompleteLoadedFiles, K>, roles?: string) => Promise<void>;
}

/**
 * Returns true if assets were found and startApp was launched.
 * Returns false (silently) if the manifest is absent/malformed or any
 * listed file 404s — caller falls back to the manual upload UI.
 */
export async function tryAutoload(options: AutoloadOptions): Promise<boolean> {
  const { assetKey: version, assetsDir } = resolveClientVersion();

  // Cache first — if we've booted with these assets before, skip the
  // network entirely. This is the PWA install-and-go path: first run pays
  // the network/upload cost, every subsequent run reads from IndexedDB.
  let cachedKey = version;
  let cached = await getCached(version);
  // Bundles cached before #681 may sit under a legacy key (e.g. '761' from a
  // VITE_CLIENT_VERSION=761 build); boot from them and move them over.
  for (const legacyKey of cached ? [] : resolveLegacyCacheKeys()) {
    cached = await getCached(legacyKey);
    if (cached) {
      cachedKey = legacyKey;
      break;
    }
  }
  if (cached) {
    options.onStatus('Loading cached assets...');
    try {
      await options.startApp(cached, true);
      if (cachedKey !== version) void migrateCached(cachedKey, version, cached);
      return true;
    } catch (e) {
      // Stale or corrupt bundle — drop it and fall through to the live
      // manifest/upload paths so one bad cache write can't brick the app.
      // Reset the status too: if the manifest path bails silently (e.g.
      // offline), "Loading cached assets..." must not linger as a lie.
      debugConsole?.warn('Cached assets failed to boot; clearing cache:', e);
      await clearCached(cachedKey);
      options.onStatus(e instanceof AssetParseError ? e.message : 'Could not start from saved assets. Drop files to load manually.', true);
    }
  } else if (!cacheAvailable()) {
    options.onCacheNotice?.('unavailable');
  } else if (consumeEvictionNotice(version)) {
    // We cached this version before and now it's gone — the browser
    // evicted it. Tell the user once why "instant offline boot" regressed
    // to a network load; a later successful boot re-caches automatically.
    options.onCacheNotice?.('evicted');
  }

  return fetchSelectedFiles(FILE_KEYS, { ...options, startApp: (files) => options.startApp(files) }, baseForDir(assetsDir));
}

/**
 * Move a bundle to its current key. The legacy copy is dropped only once the
 * new one is stored, so a failed write keeps offline play working.
 */
async function migrateCached(from: string, to: string, files: CompleteLoadedFiles): Promise<void> {
  const result = await putCached(to, files);
  if (result.ok) await clearCached(from);
}

/**
 * Fetch only the assets a specialized client needs. Unlike tryAutoload, this
 * deliberately bypasses the full offline-bundle cache: a partial bundle must
 * never overwrite or masquerade as the four-file offline entry.
 */
export async function tryAutoloadFiles<K extends FileKey>(
  fileKeys: readonly K[],
  options: SelectedAutoloadOptions<K>,
  assetsDir?: string,
): Promise<boolean> {
  if (fileKeys.length === 0) return false;
  const base = baseForDir(assetsDir ?? resolveClientVersion().assetsDir);
  return fetchSelectedFiles(fileKeys, options, base, 'Check the files on the host and retry.');
}

async function fetchSelectedFiles<K extends FileKey>(
  fileKeys: readonly K[],
  options: SelectedAutoloadOptions<K>,
  base: string,
  recovery = 'Drop files to load manually.',
): Promise<boolean> {

  // Probe manifest first. Missing / non-JSON / wrong shape = silent fallback.
  let manifest: Manifest<K>;
  try {
    const res = await fetch(`${base}/manifest.json`);
    if (!res.ok) return false;
    const json: unknown = await res.json();
    if (!isValidManifest(json, fileKeys)) {
      debugConsole?.warn(`Asset autoload: malformed manifest at ${base}/manifest.json`);
      return false;
    }
    manifest = json;
  } catch {
    return false;
  }

  // Manifest succeeded — autoload is committed. Surface that to the user
  // immediately so the drop-zone doesn't sit there during the .spr fetch
  // and look like it's waiting for input. A later file 404 (partial folder)
  // is treated as a config error with an explicit message rather than a
  // silent fallback: if the user set up the folder, they want to know what
  // went wrong. Network/parse errors get a generic error message so the
  // status doesn't stay stuck on "Loading...".
  options.onStatus('Loading assets...');

  try {
    const responses = await Promise.all(
      fileKeys.map(key => fetch(`${base}/${manifest.files[key]}`)),
    );
    for (let i = 0; i < responses.length; i++) {
      if (!responses[i].ok) {
        const missing = manifest.files[fileKeys[i]];
        options.onStatus(
          `Could not load ${missing}. ${recovery}`,
          true,
        );
        return false;
      }
    }

    const buffers = await Promise.all(responses.map(r => r.arrayBuffer()));
    const roles = await fetchRoles(manifest.files.roles, base);
    const loaded = {} as Pick<CompleteLoadedFiles, K>;
    fileKeys.forEach((key, i) => {
      loaded[key] = buffers[i];
      const name = manifest.files[key];
      identifyAsset(buffers[i], name);
      options.addFileToList(`${name} (${(buffers[i].byteLength / 1024).toFixed(0)} KB)`);
    });

    await options.startApp(loaded, roles);
    return true;
  } catch (e) {
    debugConsole?.warn('Asset autoload failed, falling back to manual upload:', e);
    options.onStatus(e instanceof AssetParseError ? e.message : `Could not load assets. ${recovery}`, true);
    return false;
  }
}

/** The game works without the roles file, so a missing one is only a warning. */
async function fetchRoles(name: string | undefined, base: string): Promise<string | undefined> {
  if (typeof name !== 'string') return undefined;
  try {
    const res = await fetch(`${base}/${name}`);
    if (res.ok) return await res.text();
    debugConsole?.warn(`Item roles ${name} could not be loaded (HTTP ${res.status})`);
  } catch (e) {
    debugConsole?.warn(`Item roles ${name} could not be loaded:`, e);
  }
  return undefined;
}
