import { isReady, parseHotkey } from '../hotkey';
import { readHotkeySetting } from '../hotkeyStorage';
import type { FirstSpells } from '../spells';
import { namedAction } from './actions';
import { lootButtons, slots, type Button, type LootButton } from './mapping';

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
/** What a new player finds on L1 + R1 and L1 + R2 (#956). */
const minimapZoom = (i: number): string => i === slots.length + slots.indexOf('r1') ? 'action:minimap-in' : i === slots.length + slots.indexOf('r2') ? 'action:minimap-out' : '';
export function loadBindings(who?: string): string[] {
  try {
    const value = saved(key, who);
    if (Array.isArray(value) && value.length === LAYER_COUNT * slots.length) return value.map(validBinding);
  } catch { /* Then the ones everybody starts with. */ }
  return ['exura', 'exura vita', 'utevo lux', 'exana pox', 'utamo vita', 'utani hur', ...Array<string>(18).fill('')].map((words, i) => validBinding(words || minimapZoom(i)));
}
/** From this level on a character can have a vocation, and then the spells of a beginner stop working. */
export const VOCATION_LEVEL = 8;
/** The first hotkeys: ✕ heals, □ attacks, △ makes light, ○ drinks a potion, for every vocation on the same button (#909, #965), and two zoom the small map. */
export function firstBindings({ healing, attack, light = '', drink = '' }: FirstSpells): string[] {
  const words: Partial<Record<Button, string>> = { cross: healing, square: attack, triangle: light, circle: drink };
  return Array.from({ length: LAYER_COUNT * slots.length }, (_, i) => words[slots[i]] ?? minimapZoom(i));
}
export function hasPresets(who: string): boolean {
  try { return readHotkeySetting(presetsKey, who) !== null; } catch { return true; }
}
export function hasOwnBindings(who: string): boolean {
  try { return hasPresets(who) || readHotkeySetting(key, who) !== null; } catch { return true; }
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
