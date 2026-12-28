import { controllerDefaults } from '../controls/defaults';
import { layerButtons } from './buttonNames';
import { isReady, parseHotkey } from '../hotkey';
import type { FirstSpells } from '../spells';
import { namedAction } from './actions';
import { lootButtons, slots, type LootButton } from './mapping';

/** Four layers of six slots. Names come from buttonNames: slotNames() and layerNames(). */
export const LAYER_COUNT = 4;
export const presetsKey = 'otclient.controllerPresets';
const lootKey = 'otclient.controllerLoot';
/** Each character starts with the device settings and saves its own. */
export const keyOf = (base: string, who?: string): string => who ? base + ':' + who : base;
export function saved(base: string, who?: string): unknown {
  const own = who ? localStorage.getItem(keyOf(base, who)) : null;
  return JSON.parse(own ?? localStorage.getItem(base) ?? 'null');
}

/** A hotkey as it can be used, or '' for one that cannot work: a retired action, a spell without the name it needs. */
export function validBinding(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (value.startsWith('action:')) return namedAction(value) ? value : '';
  const hotkey = parseHotkey(value);
  if (value.startsWith('item:')) return hotkey.item ? value : '';
  // A spell this server does not know stays, marked: another server may.
  return hotkey.text !== undefined || !hotkey.spell || hotkey.ask || isReady(hotkey) ? value : '';
}
const defaults = controllerDefaults.hotkeys;
const modified = layerButtons.slice(1).flatMap(held => slots.map(button => defaults.layers[held.join('+')]?.[button] ?? ''));
export function defaultBindings(): string[] {
  return [...defaults.base, ...modified].map(validBinding);
}
/** From this level on a character can have a vocation, and then the spells of a beginner stop working. */
export const VOCATION_LEVEL = 8;
/** The first hotkeys: ✕ heals, ○ drinks, □ attacks, △ makes light, for every vocation on the same button (#909, #965), and two zoom the small map. */
export function firstBindings(spells: FirstSpells): string[] {
  return [...slots.map(button => spells[defaults.first[button]] ?? ''), ...modified];
}
export function hasPresets(who: string): boolean {
  try { return localStorage.getItem(keyOf(presetsKey, who)) !== null; } catch { return true; }
}

/** The button that opens the bodies and takes from them (#766). */
export function loadLootButton(who?: string): LootButton {
  try { return lootButtons.find(button => button === saved(lootKey, who)) ?? defaults.loot; } catch { return defaults.loot; }
}
export function saveLootButton(button: LootButton, who?: string): void {
  try { localStorage.setItem(keyOf(lootKey, who), JSON.stringify(button)); } catch { /* Keep it in this session. */ }
}
