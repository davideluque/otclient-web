import { namedAction } from './gamepad/actions';
import { keyOf } from './gamepad/bindings';
import { touchSlots } from './gamepad/touchNames';
import { isReady, oncePerPress, parseHotkey } from './hotkey';

export const modifiers = ['', 'Shift+', 'Ctrl+', 'Alt+'] as const;
export type Modifier = typeof modifiers[number];
type Press = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

export function placeOf({ code, ctrlKey, metaKey, shiftKey, altKey }: Press): string {
  if (metaKey || Number(ctrlKey) + Number(shiftKey) + Number(altKey) > 1) return '';
  return (ctrlKey ? 'Ctrl+' : shiftKey ? 'Shift+' : altKey ? 'Alt+' : '') + code;
}

const letters = (row: string) => [...row].map(letter => 'Key' + letter);
const functions = Array.from({ length: 12 }, (_, i) => 'F' + (i + 1));
export const keyRows = [
  ['Escape', ...functions],
  ['Backquote', ...[...'1234567890'].map(n => 'Digit' + n), 'Minus', 'Equal', 'Backspace'],
  ['Tab', ...letters('QWERTYUIOP'), 'BracketLeft', 'BracketRight', 'Backslash'],
  ['CapsLock', ...letters('ASDFGHJKL'), 'Semicolon', 'Quote', 'Enter'],
  ['ShiftLeft', ...letters('ZXCVBNM'), 'Comma', 'Period', 'Slash', 'ShiftRight'],
  ['ControlLeft', 'MetaLeft', 'AltLeft', 'Space', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'],
];
const codes = new Set(keyRows.flat());
const labels: Record<string, string> = {
  Escape:'Esc', Backquote:'`', Minus:'-', Equal:'=', Backspace:'⌫', BracketLeft:'[', BracketRight:']', Backslash:'\\',
  CapsLock:'Caps', Semicolon:';', Quote:"'", ShiftLeft:'Shift', ShiftRight:'Shift', Comma:',', Period:'.', Slash:'/',
  ControlLeft:'Ctrl', AltLeft:'Alt', MetaLeft:'Cmd', ArrowLeft:'←', ArrowRight:'→', ArrowUp:'↑', ArrowDown:'↓',
};
export type Layout = { get(code: string): string | undefined };
export function keyLabel(place: string, layout?: Layout): string {
  const code = place.slice(place.indexOf('+') + 1);
  const printed = layout?.get(code)?.trim();
  return place.slice(0, -code.length).replace('+', ' + ') + (printed?.toUpperCase() || labels[code] || code.replace(/^(Key|Digit)/, ''));
}

/** One list per system for all its browsers. See docs/browser-keys.md. */
export const browserKeys = {
  Ctrl: new Set([...letters('NTWQRLCXVZ'), 'Digit0', 'Minus', 'Equal', 'Semicolon', 'Space', 'Escape', 'Tab', 'F4', 'F5', 'F6', 'F11', 'F12']),
  Alt: new Set([...letters('DEFBHSTV'), ...functions, 'Space', 'Tab', 'Escape', 'Backquote']),
  mac: new Set(['Ctrl', 'Alt']),
};

export function fixedKey(place: string, mac: boolean): string {
  const [modifier, code] = place.includes('+') ? place.split('+') : ['', place];
  if (!codes.has(code) || !modifiers.some(prefix => prefix + code === place)) return 'reserved';
  if (modifier === 'Ctrl' || modifier === 'Alt') {
    if (mac ? browserKeys.mac.has(modifier) : browserKeys[modifier].has(code)) return 'browser';
  }
  if (/^(Tab|CapsLock|ShiftLeft|ShiftRight|ControlLeft|MetaLeft|AltLeft|F11|F12)$/.test(code)) return 'reserved';
  if (code.startsWith('Arrow')) return modifier === 'Ctrl' ? 'turn' : 'walk';
  if ((!modifier || modifier === 'Shift') && /^Key[WASDQEZC]$/.test(code)) return modifier && /^Key[WASD]$/.test(code) ? 'turn' : 'walk';
  if (code === 'Enter') return !modifier ? 'chat' : modifier === 'Shift' ? 'stay' : 'reserved';
  if (code === 'Escape') return modifier ? 'reserved' : 'stop';
  if (place === 'F10') return 'help';
  return '';
}

/** The six numbers and their F keys follow the visible set. Shift always reaches set two. */
export function ringNumber(place: string): number | null {
  if (/^(Digit|F)[1-6]$/.test(place)) return Number(place.slice(-1)) - 1;
  return /^Shift\+Digit[1-6]$/.test(place) ? Number(place.slice(-1)) + 5 : null;
}
export function ringIndex(number: number, set = 0): number {
  const count = touchSlots.length;
  return (number < count ? set : 1) * count + touchSlots[number % count];
}

const start = new Map([
  ['KeyR', 'action:next-set'], ['Space', 'action:attack'], ['KeyI', 'action:inventory'],
  ['KeyM', 'action:map'], ['Alt+KeyQ', 'action:loot-nearby'],
]);
export const gameActions = new Set(start.values());
const LIMIT = 3500;
export const keysKey = 'otclient.keyboard';
export const repeatable = (binding: string) => !!binding && !namedAction(binding) && !oncePerPress(parseHotkey(binding));

function known(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!value || namedAction(value)) return true;
  const hotkey = parseHotkey(value);
  return !!hotkey.item || !!hotkey.text?.trim() || !!hotkey.spell && (hotkey.ask || isReady(hotkey));
}

/** The ring stays in its preset. All other changes belong to the character, across presets. */
export function createKeyMap(words: string[], repeat: boolean[], mac: boolean) {
  let key = keysKey, changes = new Map<string, string>(), held = new Set<string>();
  const defaults = new Map([...start].filter(([place]) => !fixedKey(place, mac)));
  const initial = (place: string) => defaults.get(place) ?? '';
  function binding(place: string, set = 0): string {
    const number = ringNumber(place);
    return number === null ? changes.get(place) ?? initial(place) : words[ringIndex(number, set)] ?? '';
  }
  function repeats(place: string, set = 0): boolean {
    const number = ringNumber(place);
    return number === null ? held.has(place) : !!repeat[ringIndex(number, set)] && repeatable(binding(place, set));
  }
  function load(who?: string): void {
    key = keyOf(keysKey, who);
    changes.clear();
    held.clear();
    try {
      const raw = localStorage.getItem(key);
      if (!raw || raw.length > LIMIT) return;
      const data = JSON.parse(raw);
      for (const [place, value] of Object.entries(data?.keys ?? {})) {
        if (!fixedKey(place, mac) && ringNumber(place) === null && known(value) && value !== initial(place)) changes.set(place, value);
      }
      if (Array.isArray(data?.repeat)) for (const place of data.repeat) {
        if (changes.has(place) && repeatable(binding(place))) held.add(place);
      }
    } catch { /* No saved keys. */ }
  }
  function assign(place: string, value: string, again?: boolean, set = 0): boolean {
    if (fixedKey(place, mac) || !known(value)) return false;
    again = (again ?? repeats(place, set)) && repeatable(value);
    const number = ringNumber(place);
    if (number !== null) {
      const index = ringIndex(number, set);
      words[index] = value;
      repeat[index] = again;
      return true;
    }
    const next = new Map(changes), repeating = new Set(held);
    if (value === initial(place)) next.delete(place); else next.set(place, value);
    if (again) repeating.add(place); else repeating.delete(place);
    const json = JSON.stringify({ keys: Object.fromEntries(next), repeat: [...repeating] })
      .replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    if (json.length > LIMIT) return false;
    changes = next;
    held = repeating;
    try {
      if (changes.size) localStorage.setItem(key, json); else localStorage.removeItem(key);
    } catch { /* Keep it for this session. */ }
    return true;
  }
  return {
    mac, binding, repeats, load, assign,
    find(action: string, set = 0): string | undefined {
      const matches = (place: string) => {
        const id = binding(place, set);
        return id === action || action === 'action:attack' && id === 'action:next';
      };
      for (const place of [...defaults.keys(), ...changes.keys()]) if (matches(place)) return place;
      for (const prefix of ['', 'Shift+']) for (const n of '123456') {
        const place = prefix + 'Digit' + n;
        if (matches(place)) return place;
      }
    },
    reset(): void {
      changes.clear();
      held.clear();
      try { localStorage.removeItem(key); } catch { /* Keep it for this session. */ }
    },
  };
}
export type KeyMap = ReturnType<typeof createKeyMap>;
