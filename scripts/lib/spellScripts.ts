import type { SpellDef, SpellGroup, Vocation } from '../../src/lib/spells';

/** One spell script of a server: where it lies below data/scripts/spells, and its text. */
export interface SpellScript { path: string; text: string }

/** Not cast by a player's words: runes are used, and the rest belongs to monsters and tests. */
const OTHER_FOLDERS = ['runes', 'spells_monsters', 'monster', 'soulpit'];
const VOCATIONS: readonly Vocation[] = ['none', 'knight', 'paladin', 'druid', 'sorcerer', 'monk'];

/** What `spell:<name>(…)` was called with, or undefined. */
const call = (text: string, name: string): string | undefined =>
  new RegExp(`^\\s*spell:${name}\\((.*)\\)\\s*(?:--.*)?$`, 'm').exec(text)?.[1].trim();
const quoted = (args: string | undefined): string[] => [...(args ?? '').matchAll(/"([^"]*)"/g)].map(match => match[1]);

/** A number, a product such as `2 * 1000`, or a `local` of the same file that holds one. */
function amount(text: string, args: string | undefined): number | undefined {
  if (args === undefined) return undefined;
  const value = args.split(',')[0].trim();
  if (/^\d+(\s*\*\s*\d+)*$/.test(value)) return value.split('*').reduce((product, factor) => product * Number(factor), 1);
  const local = /^\w+$/.test(value) ? new RegExp(`^local ${value} = ([\\d *]+?)\\s*(?:--.*)?$`, 'm').exec(text)?.[1] : undefined;
  return local === undefined ? undefined : amount(text, local);
}

function groupOf(path: string, words: string, group: string | undefined): SpellGroup {
  if (/^(conjuring|familiar)\//.test(path) || words === 'utevo res') return 'conjure';
  return group === 'attack' || group === 'healing' ? group : 'support';
}

function parameterOf(text: string, words: string): SpellDef['parameter'] {
  if (call(text, 'hasPlayerNameParam') === 'true' || call(text, 'playerNameParam') === 'true') return 'player name';
  if (words === 'exani hur') return 'up or down';
  if (words === 'utevo res' || words === 'utevo res ina') return 'creature name';
  return undefined; // Some scripts take words they never read.
}

export function readSpell({ path, text }: SpellScript): SpellDef | null {
  const [words] = quoted(call(text, 'words')), [name] = quoted(call(text, 'name'));
  // Words that begin with # cannot be said: other scripts cast those.
  if (!words || !name || words.startsWith('#') || OTHER_FOLDERS.includes(path.split('/')[0]) || /(^|\/)#/.test(path)) return null;
  const who = quoted(call(text, 'vocation')).map(vocation => vocation.split(';')[0]);
  const group = groupOf(path, words, quoted(call(text, 'group'))[0]);
  const targetOrDirection = call(text, 'needCasterTargetOrDirection') === 'true';
  const parameter = parameterOf(text, words);
  const level = amount(text, call(text, 'level')), mana = amount(text, call(text, 'mana'));
  return {
    words, name, group,
    cooldownMs: amount(text, call(text, 'cooldown')) || 2000, // Some say 0; the client still needs a pause.
    ...level && { level },
    ...mana && { mana },
    // "elder druid" is a druid; without a list everybody can cast it.
    ...who.length > 0 && { vocations: VOCATIONS.filter(base => who.some(vocation => vocation.split(' ').includes(base))) },
    ...parameter && { parameter },
    ...(targetOrDirection || call(text, 'needDirection') === 'true') && { facing: true as const },
    ...targetOrDirection && group === 'attack' && { strike: true as const },
  };
}

/** Every spell once, by group and level. */
export function readSpells(scripts: readonly SpellScript[]): SpellDef[] {
  const order: readonly SpellGroup[] = ['attack', 'healing', 'support', 'conjure'];
  const spells = new Map<string, SpellDef>();
  for (const script of scripts) {
    const spell = readSpell(script);
    if (spell && !spells.has(spell.words)) spells.set(spell.words, spell);
  }
  return [...spells.values()].sort((a, b) =>
    order.indexOf(a.group!) - order.indexOf(b.group!) || (a.level ?? 0) - (b.level ?? 0) || a.words.localeCompare(b.words, 'en'));
}

/** The list as a TypeScript file: one line per spell, so that a change on the server reads well in a diff. */
export function spellFile(spells: readonly SpellDef[], server: string, up: string): string {
  const value = (v: unknown): string => Array.isArray(v) ? `[${v.map(value).join(', ')}]` : typeof v === 'string' ? `'${v.replaceAll("'", "\\'")}'` : String(v);
  const lines = spells.map(spell => `  { ${Object.entries(spell).map(([key, v]) => `${key}: ${value(v)}`).join(', ')} },`);
  return `// Made with \`npm run spells\` from the spell scripts of ${server}. Do not edit by hand.\n`
    + `import type { SpellDef } from '${up}spells';\n\nexport const spells: readonly SpellDef[] = [\n${lines.join('\n')}\n];\n`;
}
