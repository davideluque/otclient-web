import { parseHotkey } from '../hotkey';
import { readHotkeySetting } from '../hotkeyStorage';
import { SPELLS, type SpellDef, type Vocation } from '../spells';
import { namedAction } from './actions';

/** The character the hotkeys belong to, and the players a spell can be for. */
export interface HotkeyOwner {
  /** Server and name: what the hotkeys are saved under. */
  id: string;
  level(): number | null;
  people(): People;
}
export interface People {
  party: string[];
  nearby: string[];
  vip: { name: string; online: boolean }[];
}

const vocationNames: Readonly<Record<Vocation, string>> = {
  knight: 'Knight', paladin: 'Paladin', druid: 'Druid', sorcerer: 'Sorcerer', monk: 'Monk', none: 'No vocation yet',
};
export const vocationName = (vocation: Vocation): string => vocationNames[vocation];
/** The vocations this server's spells know; empty where its list does not say. */
export const vocations: readonly Vocation[] = (Object.keys(vocationNames) as Vocation[])
  .filter(vocation => SPELLS.some(spell => spell.vocations?.includes(vocation)));

const key = 'jamera.vocation';
/** Holds the answer also where nothing can be saved, and spares reading it for every picture. */
const answers = new Map<string, Vocation | null>();
/** The characters whose vocation the server said: they are never asked. */
const told = new Set<string>();
export const vocationTold = (owner: HotkeyOwner | null): boolean => !!owner && told.has(owner.id);
export function tellVocation(owner: HotkeyOwner, vocation: Vocation): void {
  told.delete(owner.id);
  saveVocation(owner, vocation);
  told.add(owner.id);
}
/** Where the server does not say it, the player is asked once. */
export function loadVocation(owner: HotkeyOwner | null): Vocation | null {
  if (!owner) return null;
  let vocation = answers.get(owner.id);
  if (vocation !== undefined) return vocation;
  try {
    const saved = readHotkeySetting(key, owner.id);
    vocation = vocations.find(one => one === saved) ?? null;
  } catch { vocation = null; }
  answers.set(owner.id, vocation);
  return vocation;
}
export function saveVocation(owner: HotkeyOwner, vocation: Vocation): void {
  if (told.has(owner.id)) return; // The question was still open when the server said it.
  answers.set(owner.id, vocation);
  try { localStorage.setItem(key + ':' + owner.id, vocation); } catch { /* Asked again after the next start. */ }
}

export const canLearn = (spell: SpellDef, vocation: Vocation | null): boolean =>
  !vocation || !spell.vocations || spell.vocations.includes(vocation);

/** Why this character cannot use a hotkey now, in a word or two; null when it can. */
export function whyNot(binding: string, vocation: Vocation | null, level: number | null): string | null {
  if (!binding || namedAction(binding)) return null;
  const { spell, text, item } = parseHotkey(binding);
  if (!spell) return text !== undefined || item ? null : 'Not on this server';
  if (!canLearn(spell, vocation)) return 'Other vocation';
  return level !== null && (spell.level ?? 0) > level ? 'Level ' + spell.level : null;
}
