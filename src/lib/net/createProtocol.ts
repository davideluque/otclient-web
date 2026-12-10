// Protocol/version profile resolver. The one place that knows which wire
// implementation backs a client version, so code outside src/lib/net/ never
// imports from a version folder (net/7.6/, ...) directly.
//
// Two version notions are kept apart on purpose:
//   - `version`     the asset/protocol-family key (?version= / VITE_CLIENT_VERSION,
//                   see clientVersion.ts); selects the asset directory.
//   - `wireVersion` the client-version field sent in the login packet. Canonical
//                   7.6 servers accept 760; the Jamera server demands 761.

import type { AccountKind, GameProtocol, ProtocolConfig } from './common/types';
import { GameProtocol as Protocol76 } from './7.6/GameProtocol';
import { JameraGameProtocol } from './7.6/jamera/JameraGameProtocol';
import { GameProtocol as Protocol86 } from './8.6/GameProtocol';

export interface ProtocolProfile {
  /** Profile key, e.g. '760'. */
  readonly version: string;
  /** Asset directory relative to the app base URL, e.g. 'assets/760'. */
  readonly assetsDir: string;
  /** How accounts are identified at login; drives the login form's validation. */
  readonly accountKind: AccountKind;
  /** Default client version sent in the login packet. */
  readonly wireVersion: number;
  /**
   * Build the game protocol (login packets included, see GameProtocol.login).
   * `config` overrides individual fields; e.g. a `?clientVersion=` override
   * passes `{ clientVersion }`.
   */
  createGameProtocol(config?: Partial<ProtocolConfig>): GameProtocol;
}

/**
 * Canonical OT 7.6 (wire 760) and Jamera's 7.6 variant (wire 761), both on
 * the 7.6 asset set; Tibia 8.60 (wire 860, TFS 1.8 Downgrade 8.60) on its own.
 */
const PROFILES: Readonly<Record<string, {
  wireVersion: number;
  assetsDir: string;
  accountKind: AccountKind;
  create: new (config: Partial<ProtocolConfig>) => GameProtocol;
}>> = {
  '760': { wireVersion: 760, assetsDir: 'assets/760', accountKind: 'number', create: Protocol76 },
  // Jamera = canonical 7.6 + server extensions (NPC shop, login queue).
  '761': { wireVersion: 761, assetsDir: 'assets/760', accountKind: 'number', create: JameraGameProtocol },
  // RSA + XTEA/Adler-32 framing + game-login challenge; account names.
  '860': { wireVersion: 860, assetsDir: 'assets/860', accountKind: 'name', create: Protocol86 },
};

/** Profile used by the Jamera login screen (7.6 wire, clientVersion 761). */
export const JAMERA_PROFILE_VERSION = '761';

/** True for a profile key resolveProtocolProfile accepts. */
export function isKnownProfileVersion(version: string): boolean {
  return Object.hasOwn(PROFILES, version);
}

/**
 * Pick the login screen's protocol profile: a known `urlVersion`
 * (`?version=`, honoured only where the caller allows it, e.g. dev builds),
 * else a known `envVersion` (VITE_CLIENT_VERSION), else the Jamera profile.
 * Unknown values are ignored rather than thrown: a stale bookmark or a typo
 * must still reach a working login form.
 */
export function selectProfileVersion(urlVersion: string | null | undefined, envVersion: string | undefined): string {
  for (const candidate of [urlVersion, envVersion]) {
    const version = candidate?.trim();
    if (version && isKnownProfileVersion(version)) return version;
  }
  return JAMERA_PROFILE_VERSION;
}

/**
 * Parse an RSA public modulus given as decimal or `0x` hex (e.g. from
 * VITE_RSA_MODULUS). Returns undefined for anything that is not a positive
 * 1024-bit integer, the only block size the 8.x login packets use.
 */
export function parseRsaModulus(raw: string | null | undefined): bigint | undefined {
  const text = raw?.trim();
  if (!text || !/^(?:\d+|0x[0-9a-f]+)$/i.test(text)) return undefined;
  const modulus = BigInt(text);
  return modulus >> BigInt(1023) === BigInt(1) ? modulus : undefined;
}

export function resolveProtocolProfile(version: string): ProtocolProfile {
  const entry = isKnownProfileVersion(version) ? PROFILES[version] : undefined;
  if (entry === undefined) {
    throw new Error(
      `Unsupported client version '${version}'. Supported: ${Object.keys(PROFILES).join(', ')}.`,
    );
  }
  const { wireVersion, assetsDir, accountKind, create: Impl } = entry;
  return {
    version,
    assetsDir,
    accountKind,
    wireVersion,
    createGameProtocol: (config = {}) => new Impl({ clientVersion: wireVersion, ...config }),
  };
}
