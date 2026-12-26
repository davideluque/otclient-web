import { isReady, parseHotkey } from '../hotkey';
import { readHotkeySetting } from '../hotkeyStorage';
import { loadSpellSlots, SPELLS } from '../spells';
import { namedAction } from './actions';
import { lootButtons, slots, type LootButton } from './mapping';

/** Four layers of six slots. Names come from buttonNames: slotNames() and layerNames(). */
export const LAYER_COUNT = 4;
const key = 'jamera.controllerSpells';
const repeatKey = 'jamera.controllerRepeat';
export const presetsKey = 'jamera.controllerPresets';
const lootKey = 'jamera.controllerLoot';
/** Each character has its own; what this device saved before that is where a new one starts. */
export const keyOf = (base: string, who?: string): string => who ? base + ':' + who : base;
export function saved(base: string, who?: string): unknown {
  return JSON.parse(who && readHotkeySetting(base, who) || (localStorage.getItem(base) ?? 'null'));
}

/** A hotkey as it can be used, or '' for one that cannot work: a retired action, a spell without the name it needs. */
export function validBinding(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (value.startsWith('action:')) return namedAction(value) ? value : '';
  const hotkey = parseHotkey(value);
  // A spell this server does not know stays, marked: another server may.
  return hotkey.text !== undefined || !hotkey.spell || hotkey.ask || isReady(hotkey) ? value : '';
}
export function loadBindings(who?: string): string[] {
  try {
    const value = saved(key, who);
    if (Array.isArray(value) && value.length === LAYER_COUNT * slots.length) return value.map(validBinding);
  } catch { /* Use the current touch slots on first use or invalid data. */ }
  return [...loadSpellSlots(), 'exana pox', 'utamo vita', 'utani hur', ...Array<string>(18).fill('')].map(validBinding);
}
/** From this level on a character can have a vocation, and then the spells of a beginner stop working. */
export const VOCATION_LEVEL = 8;
/** What a character without a vocation can cast from level 1: ✕ heals, □ attacks. Null where the server has no such spells (#909). */
export function starterBindings(): string[] | null {
  const words = (group: 'healing' | 'attack') => SPELLS.find(spell => spell.group === group && spell.vocations?.includes('none') && (spell.level ?? 0) <= 1)?.words;
  const heal = words('healing'), attack = words('attack');
  if (!heal || !attack) return null;
  return Array.from({ length: LAYER_COUNT * slots.length }, (_, i) => slots[i] === 'cross' ? heal : slots[i] === 'square' ? attack : '');
}
export function hasPresets(who: string): boolean {
  try { return readHotkeySetting(presetsKey, who) !== null; } catch { return true; }
}
export function hasOwnBindings(who: string): boolean {
  try { return hasPresets(who) || readHotkeySetting(key, who) !== null; } catch { return true; }
}
/** Hotkeys of this character, or those this device had before each character had its own. */
export function hasSavedBindings(who: string): boolean {
  try { return hasOwnBindings(who) || localStorage.getItem(key) !== null || localStorage.getItem(presetsKey) !== null; } catch { return true; }
}
export function saveBindings(value: string[], who?: string): void {
  try { localStorage.setItem(keyOf(key, who), JSON.stringify(value)); } catch { /* In-memory bindings survive this session. */ }
}

export function loadRepeatSlots(who?: string): boolean[] {
  const count = LAYER_COUNT * slots.length;
  try {
    const values = saved(repeatKey, who);
    if (Array.isArray(values) && values.length === count && values.every(v => typeof v === 'boolean')) return values;
  } catch { /* Old profiles and unavailable storage default to edge-triggered casting. */ }
  return Array<boolean>(count).fill(false);
}
export function saveRepeatSlots(values: readonly boolean[], who?: string): void {
  try { localStorage.setItem(keyOf(repeatKey, who),JSON.stringify(values)); } catch { /* Keep the session preference. */ }
}

/** The button that opens the bodies and takes from them (#766). */
export function loadLootButton(who?: string): LootButton {
  try { return lootButtons.find(button => button === saved(lootKey, who)) ?? 'cross'; } catch { return 'cross'; }
}
export function saveLootButton(button: LootButton, who?: string): void {
  try { localStorage.setItem(keyOf(lootKey, who), JSON.stringify(button)); } catch { /* Keep it in this session. */ }
}
