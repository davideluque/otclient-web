import { resolveClientVersion } from './clientVersion';
import { firstSpellsOf, spellsOf } from './net/createProtocol';

/**
 * What the spell bar, the hotkeys and the HUD know about spells. Each server
 * has its own list in its folder below net/.
 *
 * Most have a painted picture in /assets/spells/ (docs/spell-pictures.md);
 * the others get a small one made from their words (gamepad/spellPictures.ts).
 */

export type SpellGroup = 'attack' | 'healing' | 'support' | 'conjure';
/** `none`: a character that has not chosen yet. */
export type Vocation = 'none' | 'knight' | 'paladin' | 'druid' | 'sorcerer' | 'monk';

/** The first spells and optional potion for a new character. */
export interface FirstSpells { healing: string; attack: string; light?: string; drink?: string }

export interface SpellDef {
  /** The incantation — also the unique id. Cast by saying these words. */
  words: string;
  name: string;
  /** `conjure` also holds summoning. */
  group: SpellGroup;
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

/** The painted pictures for all spells, by file name (docs/spell-pictures.md). */
const PAINTED: ReadonlySet<string> = new Set(`
  animatedeadrune annihilation apprenticesstrike arrowcall avalancherune avatarofbalance avataroflight
  avatarofnature avatarofsteel avatarofstorm balancedbrawl berserk blankrune bloodrage bruisebane brutalstrike
  buzz cancelinvisibility cancelmagicshield chainedpenance challenge chameleonrune charge chillout
  chivalrouschallenge conjurearrow conjurebolt conjureexplosivearrow conjurepiercingbolt conjurepoisonedarrow
  conjurepowerbolt conjureroyalstar conjuresniperarrow conjurewandofdarkness convincecreaturerune creatureillusion
  curebleeding cureburning curecurse cureelectrification curepoison curepoisonrune curse deathstrike
  destroyfieldrune devastatingknockout disintegraterune divinecaldera divinedazzle divineempowerment divinegrenade
  divinehealing divinemissile doublejab electrify enchantparty enchantspear enchantstaff energybeam energybombrune
  energyfieldrune energystrike energywallrune energywave enlightenparty envenom eternalwinter etherealspear
  executionersthrow explosionrune exposeweakness fairwoundcleansing fierceberserk findfiend findperson
  fireballrune firebombrune firefieldrune firewallrune firewave flamestrike flurryofblows focusharmony
  focusserenity food forcefuluppercut frontsweep greatdeathbeam greatenergybeam greaterflurryofblows
  greatertigerclash greatfireballrune greatfirewave greatlight groundshaker haste healfriend healparty
  heavymagicmissilerune hellscore holyflash holymissilerune housedoorlist houseguestlist housekick
  housesubownerlist iceburst icestrike icewave iciclerune ignite inflictwound intensehealing intensehealingrune
  intenserecovery intensewoundcleansing invisibility lesseretherealspear lesserfrontsweep levitate light
  lightestmagicmissile lightestmissilerune lighthealing lightmagicmissilerune lightning lightstoneshowerrune
  magicpatch magicrope magicshield magicwallrune masshealing massspiritmend mentorother monkfamiliar mudattack
  mysticrepulse naturesembrace paralyzerune physicalstrike poisonbombrune poisonfieldrune poisonwallrune
  practisefirewave practisehealing protector protectparty rageoftheskies recovery restoration restorebalance
  salvation sapstrength scorch sharpshooter soulfirerune spiritmend spiritualoutburst stalagmiterune
  stoneshowerrune strongenergystrike strongetherealspear strongflamestrike stronghaste strongicestrike
  strongicewave strongterrastrike suddendeathrune summoncreature summondruidfamiliar summonknightfamiliar
  summonpaladinfamiliar summonsorcererfamiliar sweepingtakedown swiftfoot swiftjab terraburst terrastrike
  terrawave thunderstormrune tigerclash trainparty ultimateenergystrike ultimateflamestrike ultimatehealing
  ultimatehealingrune ultimateicestrike ultimatelight ultimateterrastrike virtueofharmony virtueofjustice
  virtueofsustain whirlwindthrow wildgrowthrune woundcleansing wrathofnature
`.trim().split(/\s+/));

/** Spells that some server calls by another name than their picture: found by their words. */
const PAINTED_BY_WORDS: Readonly<Record<string, string>> = {
  'exana pox': 'curepoison', 'exana flam': 'cureburning', 'adana pox': 'curepoisonrune', 'adito tera': 'disintegraterune',
  'exori mort': 'deathstrike', 'exevo gran mas vis': 'rageoftheskies', 'adori dis min vis': 'lightestmagicmissile',
  'utevo gran res dru': 'summondruidfamiliar', 'utevo gran res eq': 'summonknightfamiliar',
  'utevo gran res sac': 'summonpaladinfamiliar', 'utevo gran res ven': 'summonsorcererfamiliar',
};

/** The name of a spell as a file name. */
export function spellSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, '');
}

/** The painted picture of a spell, or null when it has none. */
export function spellIconUrl(def: SpellDef): string | null {
  const slug = spellSlug(def.name);
  // Older servers call the spell that makes a "Fireball Rune" just "Fireball".
  const file = [slug, slug + 'rune', PAINTED_BY_WORDS[def.words]].find(name => PAINTED.has(name));
  return file ? `/assets/spells/${file}.webp` : null;
}

/** The spells of this page's server. */
export const SPELLS: readonly SpellDef[] = spellsOf(resolveClientVersion().profileVersion);

/** The first hotkeys here for each vocation; null where a server has none. */
export const FIRST_SPELLS = firstSpellsOf(resolveClientVersion().profileVersion);

export function spellByWords(words: string): SpellDef | undefined {
  return SPELLS.find((s) => s.words === words);
}
