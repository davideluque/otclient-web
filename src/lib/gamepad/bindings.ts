import { loadSpellSlots, spellByWords } from '../spells';
import { namedAction } from './actions';
import { slots } from './mapping';

/** Four layers of six slots. Names come from buttonNames: slotNames() and layerNames(). */
export const LAYER_COUNT = 4;
const key = 'jamera.controllerSpells';
// The pad sends a bare incantation, so spells that need a spoken argument stay empty.
const castable = (word: string): string => spellByWords(word)?.parameter ? '' : word;
export function loadBindings(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(value) && value.length === LAYER_COUNT * slots.length) {
      // A spell this server does not know stays: it may be the hotkey of another one.
      return value.map(word => typeof word === 'string' && (namedAction(word) || !word.startsWith('action:')) ? castable(word) : '');
    }
  } catch { /* Use the current touch slots on first use or invalid data. */ }
  return [...loadSpellSlots(), 'exana pox', 'utamo vita', 'utani hur', ...Array<string>(18).fill('')].map(castable);
}
export function saveBindings(value: string[]): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* In-memory bindings survive this session. */ }
}

const repeatKey = 'jamera.controllerRepeat';
export function loadRepeatSlots(): boolean[] {
  const count = LAYER_COUNT * slots.length;
  try {
    const values = JSON.parse(localStorage.getItem(repeatKey) ?? 'null');
    if (Array.isArray(values) && values.length === count && values.every(v => typeof v === 'boolean')) return values;
  } catch { /* Old profiles and unavailable storage default to edge-triggered casting. */ }
  return Array<boolean>(count).fill(false);
}
export function saveRepeatSlots(values: readonly boolean[]): void {
  try { localStorage.setItem(repeatKey,JSON.stringify(values)); } catch { /* Keep the session preference. */ }
}
