import { parseHotkey } from '../hotkey';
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

/** The vocations this server's spells know; empty where its list does not say. */
export const vocations: readonly Vocation[] = (['knight', 'paladin', 'druid', 'sorcerer', 'monk', 'none'] as const)
  .filter(vocation => SPELLS.some(spell => spell.vocations?.includes(vocation)));

const key = 'otclient.vocation';
/** Holds it also where nothing can be saved, and spares reading it for every picture. */
const answers = new Map<string, Vocation | null>();
export function loadVocation(owner: HotkeyOwner | null): Vocation | null {
  if (!owner) return null;
  let vocation = answers.get(owner.id);
  if (vocation !== undefined) return vocation;
  try {
    const saved = localStorage.getItem(key + ':' + owner.id);
    vocation = vocations.find(one => one === saved) ?? null;
  } catch { vocation = null; }
  answers.set(owner.id, vocation);
  return vocation;
}
export function saveVocation(owner: HotkeyOwner, vocation: Vocation): void {
  answers.set(owner.id, vocation);
  try { localStorage.setItem(key + ':' + owner.id, vocation); } catch { /* The server says it again after the next start. */ }
}

/** What the server answers when you look at yourself: "You see yourself. You are an elite knight." */
export const LOOK_AT_SELF = /^You see yourself\b/;
export function vocationIn(text: string): Vocation | null {
  if (!LOOK_AT_SELF.test(text)) return null;
  if (/\. You have no vocation\./.test(text)) return 'none';
  const word = /\. You are [^.]*?\b(\w+)\./.exec(text)?.[1];
  return vocations.find(vocation => vocation !== 'none' && vocation === word) ?? null;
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
