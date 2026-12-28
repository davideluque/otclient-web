// Protocol/version profile resolver. The one place that knows which wire
// implementation backs a client version, so code outside src/lib/net/ never
// imports from a version folder (net/7.6/, ...) directly.
//
// Profile metadata (keys, asset dirs, .dat versions) lives in profiles.ts;
// clientVersion.ts resolves the active profile once for both the assets and
// the protocol.

import type { AccountKind, GameProtocol, ProtocolConfig } from './common/types';
import { PROFILE_INFO, isKnownProfileVersion } from './profiles';
import { GameProtocol as Protocol76 } from './7.6/GameProtocol';
import { JameraGameProtocol } from './7.6/jamera/JameraGameProtocol';
import { GameProtocol as Protocol86 } from './8.6/GameProtocol';
import { CanaryGameProtocol } from './8.6/canary/CanaryGameProtocol';
import { spells as spells76 } from './7.6/spells';
import { LIGHT_SERVER_IDS } from './7.6/lights';
import { spells as spells86 } from './8.6/spells';
import { spells as spellsCanary } from './8.6/canary/pace';
import type { FirstSpells, SpellDef, Vocation } from '../spells';
import { firstSpells } from './8.6/firstSpells';
import { fluidPatterns } from './8.6/fluidPatterns';

export interface ProtocolProfile {
  /** Profile key, e.g. '760'. */
  readonly version: string;
  /** Asset directory relative to the app base URL, e.g. 'assets/760'. */
  readonly assetsDir: string;
  /** How accounts are identified at login; drives the login form's validation. */
  readonly accountKind: AccountKind;
  /** Default client version sent in the login packet. */
  readonly wireVersion: number;
  /** Version the profile's Tibia.dat is parsed as. */
  readonly datVersion: number;
  /**
   * Build the game protocol (login packets included, see GameProtocol.login).
   * `config` overrides individual fields; e.g. a `?clientVersion=` override
   * passes `{ clientVersion }`.
   */
  createGameProtocol(config?: Partial<ProtocolConfig>): GameProtocol;
}

export { JAMERA_PROFILE_VERSION, isKnownProfileVersion, selectProfileVersion } from './profiles';

/**
 * Canonical OT 7.6 (wire 760) and Jamera's 7.6 variant (wire 761), both on
 * the 7.6 asset set; Tibia 8.60 (wire 860, TFS 1.8 Downgrade 8.60) on its own.
 */
const IMPLEMENTATIONS: Readonly<Record<string, new (config: Partial<ProtocolConfig>) => GameProtocol>> = {
  '760': Protocol76,
  // Jamera = canonical 7.6 + server extensions (NPC shop, login queue).
  '761': JameraGameProtocol,
  // RSA + XTEA/Adler-32 framing + game-login challenge; account names.
  '860': Protocol86,
  '860-canary': CanaryGameProtocol,
};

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
  const info = isKnownProfileVersion(version) ? PROFILE_INFO[version] : undefined;
  const Impl = Object.hasOwn(IMPLEMENTATIONS, version) ? IMPLEMENTATIONS[version] : undefined;
  if (info === undefined || Impl === undefined) {
    throw new Error(
      `Unsupported client version '${version}'. Supported: ${Object.keys(PROFILE_INFO).join(', ')}.`,
    );
  }
  const { wireVersion, assetsDir, datVersion, accountKind } = info;
  return {
    version,
    assetsDir,
    accountKind,
    wireVersion,
    datVersion,
    createGameProtocol: (config = {}) => new Impl({ clientVersion: wireVersion, ...config }),
  };
}

const SPELL_LISTS: Readonly<Record<string, readonly SpellDef[]>> = {
  '760': spells76, '761': spells76, '860': spells86, '860-canary': spellsCanary,
};
/** What can be cast on a profile's server. */
export const spellsOf = (version: string): readonly SpellDef[] => SPELL_LISTS[version] ?? [];
const FIRST_SPELLS: Readonly<Record<string, Readonly<Record<Vocation, FirstSpells>>>> = { '860': firstSpells, '860-canary': firstSpells };
export const firstSpellsOf = (version: string): Readonly<Record<Vocation, FirstSpells>> | null => FIRST_SPELLS[version] ?? null;
const FLUID_PATTERNS: Readonly<Record<string, readonly number[]>> = { '860': fluidPatterns, '860-canary': fluidPatterns };
/** Which place in its picture a fluid has, where the server sends the fluid and not its colour. */
export const fluidPatternsOf = (version: string): readonly number[] | null => FLUID_PATTERNS[version] ?? null;
const LIGHTS: Readonly<Record<string, readonly number[]>> = { '760': LIGHT_SERVER_IDS, '761': LIGHT_SERVER_IDS };
/** Server ids of the lights that Use lights or puts out, where the asset set does not mark them. */
export const lightsOf = (version: string): readonly number[] => LIGHTS[version] ?? [];
