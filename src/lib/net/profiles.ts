// Protocol profile metadata: which client versions exist and which assets
// and .dat layout each one uses. Kept free of protocol implementations so the
// asset side (clientVersion.ts, the map viewer) can read it without pulling
// the wire code into its bundle; createProtocol.ts attaches the
// implementations.
//
// Profile keys:
//   '760'  canonical OT 7.6: sends client version 760. Jamera REJECTS it.
//   '761'  Jamera's 7.6 variant (default): sends 761, adds the NPC shop and
//          login queue. Same 7.6 asset set as '760'.
//   '860'  Tibia 8.60 (TFS 1.8 Downgrade): its own asset set.
//   '860-canary'  Canary (Ardora's branch) for 8.60 clients: the '860' asset set.

import type { AccountKind } from './common/types';

export interface ProfileInfo {
  /** Client version sent in the login packet. */
  readonly wireVersion: number;
  /** Asset directory relative to the app base URL, e.g. 'assets/760'. */
  readonly assetsDir: string;
  /** Version the Tibia.dat in `assetsDir` is parsed as (see parseDat). */
  readonly datVersion: number;
  /** How accounts are identified at login; drives the login form's validation. */
  readonly accountKind: AccountKind;
  /** The asset set comes with a picture of a place for the login screen (converted sets only). */
  readonly loginScene?: true;
  /** The host can add the colours of the whole map to the asset set (converted sets only). */
  readonly wholeMap?: true;
  /** Items this server sends with an amount although the asset set does not call them stackable. */
  readonly alsoStackable?: readonly number[];
  /** Items this server has and the asset set only counts past: they show the placeholder. */
  readonly withoutPicture?: readonly number[];
  /** Beds that can be slept in on this server, as [first, last] runs. */
  readonly beds?: ReadonlyArray<readonly [number, number]>;
  /** Quivers: containers worn in the right hand that hold the arrows. */
  readonly quivers?: readonly number[];
  /** Arrows and bolts, where the asset set does not say that they belong in the quiver. */
  readonly ammunition?: readonly number[];
}

export const PROFILE_INFO: Readonly<Record<string, ProfileInfo>> = {
  '760': { wireVersion: 760, assetsDir: 'assets/760', datVersion: 760, accountKind: 'number' },
  '761': { wireVersion: 761, assetsDir: 'assets/760', datVersion: 760, accountKind: 'number' },
  '860': { wireVersion: 860, assetsDir: 'assets/860', datVersion: 860, accountKind: 'name', loginScene: true, wholeMap: true },
  '860-canary': {
    wireVersion: 860, assetsDir: 'assets/860', datVersion: 860, accountKind: 'name', loginScene: true, wholeMap: true,
    alsoStackable: [51380], // painted arrow
    quivers: [35562, 35848, 35849],
    ammunition: [761, 762, 763, 774, 3446, 3447, 3448, 3449, 3450, 6528, 7363, 7364, 7365, 14251, 14252, 15792, 15793,
      16141, 16142, 16143, 21470, 22119, 25758, 35901, 35902, 53168, 53169, 53170, 53171, 53172],
    // Stronger mana potions, then the storm arrows.
    withoutPicture: [53162, 53163, 53164, 53168, 53169, 53170, 53171, 53172],
    beds: [[694, 726], [731, 745], [764, 767], [2487, 2510], [5495, 5502], [15506, 15517], [17917, 17928],
      [26088, 26099], [32473, 32536], [32541, 32566], [32795, 32804], [34312, 34323], [35189, 35193], [35203, 35209],
      [35851, 35886], [35928, 35939], [37023, 37034], [37193, 37204], [37786, 37797], [39429, 39440], [39781, 39792],
      [42279, 42290], [42351, 42362], [48441, 48441]],
  },
};

/** Profile used by the Jamera login screen (7.6 wire, clientVersion 761). */
export const JAMERA_PROFILE_VERSION = '761';

/** True for a profile key resolveProtocolProfile accepts. */
export function isKnownProfileVersion(version: string): boolean {
  return Object.hasOwn(PROFILE_INFO, version);
}

/**
 * Pick the protocol profile: a known `urlVersion` (`?version=`, honoured only
 * where the caller allows it, i.e. dev servers), else a known `envVersion`
 * (VITE_CLIENT_VERSION), else the Jamera profile. Unknown values are ignored
 * rather than thrown: a stale bookmark or a typo must still reach a working
 * login form.
 */
export function selectProfileVersion(urlVersion: string | null | undefined, envVersion: string | undefined): string {
  for (const candidate of [urlVersion, envVersion]) {
    const version = candidate?.trim();
    if (version && isKnownProfileVersion(version)) return version;
  }
  return JAMERA_PROFILE_VERSION;
}
