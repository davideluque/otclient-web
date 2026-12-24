import { recordFailure } from '../diagnostics';
import { AssetParseError, readAsset } from '../assetParseError';
import { debugConsole } from '../debugConsole';
import { tryAutoloadFiles } from '../assetAutoload';
import type { CompleteLoadedFiles } from '../fileLoader';
import { buildSpriteAtlasSliced, type SpriteAtlas } from '../spriteAtlas';
import { loadWebAssetSet, progressText, type LoadProgress, type WebAssetSet } from '../webAssets/manifest';
import { DESKTOP_SHEET_LIMITS, type SheetLimits } from '../webAssets/sheetStore';
import { createStreamingAtlas } from '../webAssets/streamingAtlas';
import { loadSheet } from '../webAssets/loadSheet';
import { setItemWireFlags } from '../net/common/itemFlags';
import { DatAttr, parseDat, parseThings, type DatFile } from '../dat';
import { ParseError } from '../parseError';
import { resolveClientVersion, resolveVersionNumber } from '../clientVersion';
import { PROFILE_INFO } from '../net/profiles';
import { objectRolesFromOtb, type ObjectRoles } from './objectRoles';
import { parseItemKnowledge } from './itemKnowledge';
import { OtbFlags, OtbGroups, parseOtb, type OtbFile, floorChangeClientIds, moveableClientIds, useableClientIds } from '../otb';
import { telemetry } from './telemetry';

/**
 * Background-loads the renderer's required assets (.dat / .spr / .otb)
 * and owns everything derived from them: the wire item flags, the OTB
 * client-id sets, and the page-lifetime sprite atlas cache. Uses
 * `tryAutoloadFiles` so the Jamera flow shares the offline demo's
 * source-of-truth resolution (clientVersion.ts → `public/assets/<set>/`)
 * without downloading the unused full-map .otbm file.
 *
 * No fallback drag-drop UI here — if auto-load fails we just log it and
 * let the caller decide what to surface.
 */

export type JameraLoadedFiles = Pick<CompleteLoadedFiles, 'dat' | 'spr' | 'otb'>;
const JAMERA_FILE_KEYS = ['dat', 'spr', 'otb'] as const;

/** OTB-derived client-id knowledge the interaction layer needs. */
export interface WireData {
  /** Ids that floor-change (stairs, ramps, holes) — NotWalkable in .dat. */
  walkOnTransitions: Map<number, string>;
  sceneryIds: Set<number>;
  floorChangeIds: Set<number>;
  /** Ids a tap handles as UseItem: containers, doors, ladders, levers, grates. */
  useableIds: Set<number>;
  /** Ids safe to address through ThrowItem when a world drag completes. */
  moveableIds: Set<number>;
  /** What the server does with food, doors, signs and scripted scenery. */
  objectRoles?: ObjectRoles;
  /** Names of items that can be carried or opened, where the asset set has them. */
  itemNames?: ReadonlyMap<number, string>;
}

export interface AssetPipelineDeps {
  autoload: typeof tryAutoloadFiles<typeof JAMERA_FILE_KEYS[number]>;
  /**
   * Parse the wire-format knowledge out of the raw files and apply the
   * item wire flags. Must run before the first map packet parses —
   * stackables misalign the stream otherwise. Cheap (one .dat parse)
   * and safe to repeat on retries.
   */
  prepareWireData: (loaded: JameraLoadedFiles, roles?: string) => WireData;
  /** May resolve later; the default decodes in short slices so input stays responsive. */
  buildAtlas: (dat: ArrayBuffer, spr: ArrayBuffer) => SpriteAtlas | Promise<SpriteAtlas>;
  /**
   * Asset directory of the active protocol profile (e.g. 'assets/760').
   * Undefined uses clientVersion.ts's resolution, which also picks the
   * .dat version, so the folder and the parser always match.
   */
  assetsDir?: string;
  /** Looks for a set whose sprites load on demand; null when the folder has none. */
  loadWebSet?: (base: string, onProgress: (progress: LoadProgress) => void) => Promise<WebAssetSet | null>;
  /** Which .dat version the active profile uses. */
  datVersion?: number;
  /** Memory for sprites that load on demand. */
  sheetLimits?: SheetLimits;
}

export interface AssetPipeline {
  /** Kick a load attempt; no-op while one is in flight or after success. */
  load(): void;
  /**
   * The current readiness gate: resolves once the wire flags exist (the
   * .dat parsed), rejects when an attempt fails — and is then replaced
   * by a fresh pending gate so a retry can wait on the new attempt
   * instead of inheriting the old rejection.
   */
  ready(): Promise<void>;
  /** What is loading right now, for the login screen. Null hides it. */
  onProgress(listener: ((text: string) => void) | null): void;
  /** Page-lifetime atlas cache — null until built (or after a failed build). */
  readonly atlas: SpriteAtlas | null;
  readonly walkOnTransitions: ReadonlyMap<number, string> | null;
  readonly sceneryIds: Set<number> | null;
  readonly floorChangeIds: Set<number> | null;
  readonly useableIds: Set<number> | null;
  readonly moveableIds: Set<number> | null;
  readonly objectRoles: ObjectRoles | null;
  readonly itemNames: ReadonlyMap<number, string> | null;
  /**
   * One-shot waiter for the atlas: fires immediately when the atlas is
   * already cached, otherwise queues until the build finishes. A single
   * slot — registering replaces the previous waiter, and null cancels
   * it (a re-login supersedes the dead session's mount).
   */
  onAtlasReady(waiter: ((atlas: SpriteAtlas) => void) | null): void;
  /** Once, with the atlas: now, or when it is built. For what no session owns. */
  withAtlas(use: (atlas: SpriteAtlas) => void): void;
}

/** The server writes an amount with these too: one it knows as a pile and the asset set does not would shift everything after it. */
function withServerPiles(dat: DatFile): DatFile {
  const piles = new Set(PROFILE_INFO[resolveClientVersion().profileVersion].alsoStackable);
  for (const thing of dat.items) if (piles.has(thing.id)) thing.attrs.set(DatAttr.Stackable, true);
  return dat;
}

/** Asset sets from here on have no doors, floor changes or 7.6 server ids in items.otb. */
const FIRST_VERSION_WITH_ROLES_FILE = 860;

export function defaultPrepareWireData(
  loaded: JameraLoadedFiles, roles?: string, version = resolveVersionNumber(),
): WireData {
  setItemWireFlags(withServerPiles(readAsset(loaded.dat, 'Tibia.dat', (b) => parseDat(b, version))));
  if (version >= FIRST_VERSION_WITH_ROLES_FILE && roles !== undefined) {
    try {
      return parseItemKnowledge(roles);
    } catch (error) {
      debugConsole?.warn('[jamera-assets] item roles ignored:', error instanceof Error ? error.message : error);
    }
  }
  const parsedOtb = readAsset(loaded.otb, 'items.otb', (b) => parseOtb(b));
  return version >= FIRST_VERSION_WITH_ROLES_FILE ? otbFlagWireData(parsedOtb) : wireDataFrom76Otb(parsedOtb);
}

/** Without a roles file: only what the flags say. Stairs, doors and food stay unknown. */
function otbFlagWireData(otb: OtbFile): WireData {
  const useableIds = new Set<number>();
  const distRead = new Set<number>();
  const useRead = new Set<number>();
  for (const { clientId, group, flags } of otb.items) {
    if (group === OtbGroups.Container || (flags & (OtbFlags.Useable | OtbFlags.Pickupable)) === OtbFlags.Useable) {
      useableIds.add(clientId);
    }
    if (flags & OtbFlags.AllowDistRead) distRead.add(clientId);
    if (flags & OtbFlags.Readable) useRead.add(clientId);
  }
  return {
    walkOnTransitions: new Map(), sceneryIds: new Set(), floorChangeIds: new Set(),
    useableIds, moveableIds: moveableClientIds(otb),
    objectRoles: {
      food: new Set(), scripted: new Set(), closedDoors: new Set(), doors: new Set(), distRead, useRead,
    },
  };
}

function wireDataFrom76Otb(parsedOtb: OtbFile): WireData {
  // The floor-change flag includes pits and trapdoors. Jamera 7.6 items.xml
  // names these stairs/stairways and downward ladders; map their server IDs
  // through the loaded OTB before looking at client map tiles.
  const stairIds = [410,411,423,432,433,459,1385,1396,3138,3219,3220,3687,3688,4834,4835,4836,4837];
  const walkOnTransitions = new Map<number, string>();
  for (const id of [...stairIds, 428, 3135, 3136]) {
    const clientId = parsedOtb.serverToClient.get(id);
    if (clientId) walkOnTransitions.set(clientId, stairIds.includes(id) ? 'stairs' : 'ladder');
  }
  const sceneryIds = new Set(parsedOtb.items.filter(item => item.group === OtbGroups.Door).map(item => item.clientId));
  return {
    walkOnTransitions,
    sceneryIds,
    floorChangeIds: floorChangeClientIds(parsedOtb),
    useableIds: useableClientIds(parsedOtb),
    moveableIds: moveableClientIds(parsedOtb),
    objectRoles: objectRolesFromOtb(parsedOtb),
  };
}

/** Changes whenever a sheet does: every file name carries a hash of its content. */
function setIdOf(set: WebAssetSet): string {
  let hash = 0x811c9dc5;
  for (const name of set.sheets) for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193);
  return `${set.sheets.length}-${(hash >>> 0).toString(16)}`;
}

/** The atlas and wire data of a set whose sprites load on demand. */
function openWebSet(set: WebAssetSet, limits: SheetLimits): { atlas: SpriteAtlas; wireData: WireData } {
  const named = <T>(name: string, parse: () => T): T => {
    try {
      return parse();
    } catch (error) {
      if (!(error instanceof ParseError)) throw error;
      throw new AssetParseError(name, error);
    }
  };
  const dat = withServerPiles(named('things', () => parseThings(set.things)));
  const wireData = named('items', () => parseItemKnowledge(set.items));
  setItemWireFlags(dat);
  const atlas = createStreamingAtlas({
    dat, spriteCount: set.spriteCount, sheetCount: set.sheets.length, setId: setIdOf(set), limits,
    load: (sheet) => loadSheet(`${set.base}/${set.sheets[sheet]}`),
  });
  return { atlas, wireData };
}

export function createAssetPipeline(deps?: Partial<AssetPipelineDeps>): AssetPipeline {
  const autoload = deps?.autoload ?? tryAutoloadFiles;
  const prepareWireData = deps?.prepareWireData ?? ((files, roles) => defaultPrepareWireData(files, roles));
  const buildAtlas = deps?.buildAtlas ?? buildSpriteAtlasSliced;
  const assetsDir = deps?.assetsDir;
  const loadWebSet = deps?.loadWebSet ?? loadWebAssetSet;
  const sheetLimits = deps?.sheetLimits ?? DESKTOP_SHEET_LIMITS;
  let progressListener: ((text: string) => void) | null = null;

  let loading = false;
  let loaded = false;
  let atlas: SpriteAtlas | null = null;
  let wireData: WireData | null = null;
  let atlasWaiter: ((atlas: SpriteAtlas) => void) | null = null;
  const atlasUsers: ((atlas: SpriteAtlas) => void)[] = [];

  // Resolved once the wire flags exist; replaced with a fresh pending
  // promise when a load attempt fails so a retry can gate on the new
  // attempt instead of inheriting the old rejection.
  let readyResolve: (() => void) | null = null;
  let readyReject: ((err: Error) => void) | null = null;
  const armGate = (): Promise<void> => {
    const gate = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    // Rejections are consumed on demand via ready() — don't let an
    // unobserved failure trip the global unhandled-rejection handler.
    gate.catch(() => { /* observed lazily */ });
    return gate;
  };
  let gate = armGate();

  function atlasBuilt(built: SpriteAtlas): void {
    atlas = built;
    loaded = true;
    readyResolve?.();
    // Consumed exactly once — re-logins re-register from scratch.
    const pending = atlasWaiter;
    atlasWaiter = null;
    pending?.(built);
    for (const use of atlasUsers.splice(0)) use(built);
    if (import.meta.env.DEV && typeof window !== 'undefined') {
      (window as unknown as { jameraAtlas: SpriteAtlas }).jameraAtlas = built;
    }
  }

  /** False when the folder has no such set, so the classic files are tried. */
  async function attemptWebSet(): Promise<boolean> {
    const startedAt = performance.now();
    const base = `${import.meta.env.BASE_URL}${assetsDir ?? resolveClientVersion().assetsDir}`;
    const set = await loadWebSet(base, (progress) => progressListener?.(progressText(progress)));
    if (!set) return false;
    telemetry('assets-loaded', {
      ms: Math.round(performance.now() - startedAt), bytes: set.things.byteLength + set.items.length, files: 2,
    });
    progressListener?.('Reading game assets…');
    // Let the page show that first: reading the things file is one long task.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const atlasStartedAt = performance.now();
    const opened = openWebSet(set, sheetLimits);
    wireData = opened.wireData;
    telemetry('atlas-ready', { ms: Math.round(performance.now() - atlasStartedAt) });
    atlasBuilt(opened.atlas);
    return true;
  }

  function attemptFailed(failure: Parameters<typeof recordFailure>[0], playerMessage?: string): void {
    recordFailure(failure);
    // The attempt failed (missing manifest, fetch error, atlas build
    // failure): reject the gate so character-select surfaces an error,
    // then re-arm a fresh promise for the retry the next gate call kicks.
    // When only the atlas build failed the gate already resolved (wire
    // flags exist, the game may proceed) and this reject is a no-op —
    // the re-arm is what matters for the retry.
    readyReject?.(new Error(playerMessage
      ?? `Game assets failed to load — check public/${assetsDir ?? 'assets/<version>'}/ and retry.`));
    gate = armGate();
  }

  async function attempt(): Promise<void> {
    if ((deps?.datVersion ?? resolveVersionNumber()) >= FIRST_VERSION_WITH_ROLES_FILE) {
      try {
        if (await attemptWebSet()) {
          loading = false;
          return;
        }
      } catch (err) {
        debugConsole?.warn('[jamera] asset set failed:', err instanceof Error ? err.message : err);
        loading = false;
        attemptFailed('Asset loading failed', err instanceof AssetParseError ? err.message
          : 'Could not load the game assets. Check the connection and the files on the host, then retry.');
        return;
      }
    }
    let failure: 'Asset loading failed' | 'Sprite atlas build failed' = 'Asset loading failed';
    let playerMessage: string | undefined;
    const loadStartedAt = performance.now();
    await autoload(JAMERA_FILE_KEYS, {
      onStatus: (msg, isError) => {
        if (isError) {
          playerMessage = msg;
          debugConsole?.warn('[jamera-assets]', msg);
        }
        else debugConsole?.info('[jamera-assets]', msg);
      },
      addFileToList: (name) => debugConsole?.info('[jamera-assets] loaded', name),
      startApp: async (files: JameraLoadedFiles, roles?: string) => {
        const bytes = files.dat.byteLength + files.spr.byteLength + files.otb.byteLength;
        telemetry('assets-loaded', {
          ms: Math.round(performance.now() - loadStartedAt),
          bytes,
          files: JAMERA_FILE_KEYS.length,
        });
        debugConsole?.info('[jamera] assets ready (dat/spr/otb)');
        wireData = prepareWireData(files, roles);
        try {
          const atlasStartedAt = performance.now();
          const built = await buildAtlas(files.dat, files.spr);
          telemetry('atlas-ready', { ms: Math.round(performance.now() - atlasStartedAt) });
          // `loaded` only flips once the atlas exists — otherwise a build
          // failure here would permanently short-circuit the guard in
          // load(), and a re-login could never retry.
          atlasBuilt(built);
          debugConsole?.info(
            `[jamera] atlas cache ready (${built.atlasTextures.pages.size} page(s), ${built.layout.size} sprites)`,
          );
        } catch (err) {
          failure = 'Sprite atlas build failed';
          if (err instanceof AssetParseError) throw err;
          readyResolve?.(); // Preserve the wire-only fallback for renderer failures.
          // Leave `loaded` false so the next in_game transition gets
          // another shot. Still expose `jameraAssets` below — the raw
          // buffers are useful for diagnosing the failure in DevTools.
          // `instanceof Error` because JS allows throwing anything; the
          // cast-and-`.message` form crashes if a non-Error is thrown.
          debugConsole?.warn('[jamera] atlas build failed:', err instanceof Error ? err.message : err);
        }
        if (import.meta.env.DEV && typeof window !== 'undefined') {
          // Dev-only DevTools hook for poking at the parsed assets (the
          // atlas has its own). Not exposed in prod for the same reason as
          // window.jameraClient.
          (window as unknown as { jameraAssets: JameraLoadedFiles }).jameraAssets = files;
        }
      },
    }, assetsDir)
      .catch((err) => {
        debugConsole?.warn('[jamera] asset auto-load failed:', err instanceof Error ? err.message : err);
      })
      .finally(() => {
        loading = false;
      });

    if (!loaded) attemptFailed(failure, playerMessage);
  }

  return {
    load: () => {
      if (loaded || loading) return;
      loading = true;
      void attempt();
    },
    ready: () => gate,
    onProgress: (listener) => { progressListener = listener; },
    get atlas() { return atlas; },
    get walkOnTransitions() { return wireData?.walkOnTransitions ?? null; },
    get sceneryIds() { return wireData?.sceneryIds ?? null; },
    get floorChangeIds() { return wireData?.floorChangeIds ?? null; },
    get useableIds() { return wireData?.useableIds ?? null; },
    get moveableIds() { return wireData?.moveableIds ?? null; },
    get objectRoles() { return wireData?.objectRoles ?? null; },
    get itemNames() { return wireData?.itemNames ?? null; },
    onAtlasReady: (waiter) => {
      if (waiter && atlas) {
        waiter(atlas);
        return;
      }
      atlasWaiter = waiter;
    },
    withAtlas: (use) => { if (atlas) use(atlas); else atlasUsers.push(use); },
  };
}
