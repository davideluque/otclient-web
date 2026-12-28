import { spellByWords, type SpellDef } from './spells';

/**
 * What one button does, kept as text:
 *
 *   exura                 a spell
 *   exura sio "Friend"    a spell with the word it needs, as the server hears it
 *   exura sio "?"         the same, and the player chooses at every press
 *   say:Label|any text    words of the player's own
 *   item:self:266         an item (#465): its number on this server, and what to do with it; a vial also has what it holds
 *   action:…              something the client does (gamepad/actions.ts)
 */
/** `use`: eat or open it. `self`: on the player. `target`: on whom the player attacks. `with`: the player chooses at every press. */
export interface HotkeyItem { id: number; how: 'use' | 'self' | 'target' | 'with'; subType: number }
export interface Hotkey {
  spell?: SpellDef;
  /** The name or word that goes with the spell. */
  name?: string;
  /** Choose the name at every press. */
  ask: boolean;
  item?: HotkeyItem;
  /** Original custom text, including when it casts a spell. */
  text?: string;
  /** What lists call it. */
  label: string;
  /** The few letters on the button's picture. */
  tag?: string;
}

const known = new Map<string, Hotkey>();

export const withName = (words: string, name: string): string => `${words} "${name.replace(/"/g, '').trim()}"`;
export const askEachTime = (words: string): string => withName(words, '?');
export const sayHotkey = (label: string, text: string): string => `say:${label.replace(/\|/g, '').trim()}|${text.trim()}`;
export const itemHotkey = ({ id, how, subType }: HotkeyItem): string => `item:${how}:${id}` + (subType ? ':' + subType : '');
const ITEM = /^item:(use|self|target|with):(\d{1,5})(?::(\d{1,3}))?$/;

function read(binding: string): Hotkey {
  const [, how, id, subType = 0] = ITEM.exec(binding) ?? [];
  if (how && Number(id) > 0 && Number(id) <= 0xffff && Number(subType) <= 0xff) {
    const item = { id: Number(id), how: how as HotkeyItem['how'], subType: Number(subType) };
    return { item, ask: false, label: 'Item', tag: how === 'target' ? 'Target' : how === 'with' ? 'Aim' : undefined };
  }
  const at = binding.startsWith('say:') ? binding.indexOf('|') : -1;
  const value = at < 0 ? binding : binding.slice(at + 1);
  const [, words, name] = /^(.*?) "([^"]*)"?$/.exec(value) ?? [undefined, value, undefined];
  const spell = spellByWords(words.trim().toLowerCase());
  if (at >= 0) {
    const label = binding.slice(4, at) || value;
    return { spell, name, ask: false, text: value, label, tag: label };
  }
  const ask = name === '?';
  if (name === undefined) return { spell, ask, label: words };
  return { spell, name, ask, label: `${words} · ${ask ? 'ask me' : name}`, tag: ask ? 'Ask' : name };
}

/** Read every frame, so each text is taken apart only once. */
export function parseHotkey(binding: string): Hotkey {
  let hotkey = known.get(binding);
  if (!hotkey) known.set(binding, hotkey = read(binding));
  return hotkey;
}

/** The spell can go to the server: it has the word it needs. */
export const isReady = ({ spell, name, ask }: Hotkey): boolean => !!spell && !ask && (!spell.parameter || !!name);
/** Does one thing per press, also when the button stays down. */
export const oncePerPress = ({ text, ask, item }: Hotkey): boolean => text !== undefined || ask || !!item;
