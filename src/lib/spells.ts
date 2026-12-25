import { resolveClientVersion } from './clientVersion';
import { spellsOf } from './net/createProtocol';

/**
 * What the spell bar, the hotkeys and the HUD know about spells. Each server
 * has its own list in its folder below net/.
 *
 * Icons are the tibia.com spell library images (static.tibia.com
 * /images/library/<slug>.png) shipped under /assets/spells/; other spells
 * show their own symbol, or the one of their group.
 */

export type SpellGroup = 'attack' | 'healing' | 'support' | 'conjure';
/** `none`: a character that has not chosen yet. */
export type Vocation = 'none' | 'knight' | 'paladin' | 'druid' | 'sorcerer' | 'monk';

export interface SpellDef {
  /** The incantation — also the unique id. Cast by saying these words. */
  words: string;
  name: string;
  /** `conjure` also holds summoning. */
  group: SpellGroup;
  /** Shown when there is no library image; without one, the symbol of the group. */
  icon?: string;
  /** Client-side recast throttle. */
  cooldownMs: number;
  /** The level it needs. */
  level?: number;
  /** Left out when it depends on the caster. */
  mana?: number;
  /** Who can cast it; left out when everybody can, or when the server's list does not say. */
  vocations?: readonly Vocation[];
  /** Additional words required after this incantation. */
  parameter?: 'player name' | 'creature name' | 'up or down';
  /** Aimed where the caster faces (direction="1" in the server's spells.xml). */
  facing?: true;
  /** Hits one creature: the tile in front, or on servers that do so the attack target. */
  strike?: true;
}

/**
 * Spell names with a downloaded tibia.com library image (58 of 72 —
 * custom spells like Berserk Paladin, long-removed ones like Force
 * Strike, and the house commands have no official image).
 */
const ICON_SLUGS: ReadonlySet<string> = new Set<string>([
  'animatedead', 'berserk', 'cancelinvisibility', 'challenge', 'chameleon',
  'conjurearrow', 'conjurebolt', 'conjureexplosivearrow', 'conjurepoisonedarrow',
  'conjurepowerbolt', 'convincecreature', 'creatureillusion', 'desintegrate',
  'destroyfield', 'enchantstaff', 'energybeam', 'energybomb', 'energyfield',
  'energystrike', 'energywall', 'energywave', 'explosion', 'findperson',
  'fireball', 'firebomb', 'firefield', 'firewall', 'firewave', 'flamestrike',
  'food', 'greatenergybeam', 'greatfireball', 'greatlight', 'haste',
  'healfriend', 'heavymagicmissile', 'intensehealing', 'intensehealingrune',
  'levitate', 'light', 'lighthealing', 'lightmagicmissile', 'magicrope',
  'magicshield', 'magicwall', 'masshealing', 'paralyze', 'poisonbomb',
  'poisonfield', 'poisonwall', 'soulfire', 'stronghaste', 'suddendeath',
  'summoncreature', 'ultimatehealing', 'ultimatehealingrune', 'ultimatelight',
  'wildgrowth',
]);

/** Slug used both for the asset filename and the tibia.com library URL. */
export function spellSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '');
}

/** /assets/spells/<slug>.png when the library image exists, else null. */
export function spellIconUrl(def: SpellDef): string | null {
  const slug = spellSlug(def.name);
  // Newer servers call the spell that makes a rune "Fireball Rune".
  const known = ICON_SLUGS.has(slug) ? slug : slug.replace(/rune$/, '');
  return ICON_SLUGS.has(known) ? `/assets/spells/${known}.png` : null;
}

const GROUP_SYMBOLS: Readonly<Record<SpellGroup, string>> = { attack: '⚔️', healing: '💚', support: '✨', conjure: '🔮' };
export const spellSymbol = (def: SpellDef): string => def.icon ?? GROUP_SYMBOLS[def.group];

/** The spells of this page's server. */
export const SPELLS: readonly SpellDef[] = spellsOf(resolveClientVersion().profileVersion);

export function spellByWords(words: string): SpellDef | undefined {
  return SPELLS.find((s) => s.words === words);
}

/** The right-side slot configuration, persisted per browser. */
export const SPELL_SLOT_COUNT = 3;
export const DEFAULT_SLOTS: readonly string[] = ['exura', 'exura vita', 'utevo lux'];
const STORAGE_KEY = 'jamera.spellSlots';

export function loadSpellSlots(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown;
    if (Array.isArray(raw) && raw.length === SPELL_SLOT_COUNT && raw.every((w) => spellByWords(String(w)))) {
      return raw.map(String);
    }
  } catch { /* fall through to defaults */ }
  return [...DEFAULT_SLOTS];
}

export function saveSpellSlots(slots: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slots.slice(0, SPELL_SLOT_COUNT)));
  } catch { /* storage blocked — session-only config */ }
}
