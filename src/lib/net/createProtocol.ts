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

export function resolveProtocolProfile(version: string): ProtocolProfile {
  const entry = Object.hasOwn(PROFILES, version) ? PROFILES[version] : undefined;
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
