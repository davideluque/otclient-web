import { spellByWords, type SpellDef } from './spells';

/**
 * What one button does, kept as text, so that hotkeys saved long ago stay valid:
 *
 *   exura                 a spell
 *   exura sio "Friend"    a spell with the word it needs, as the server hears it
 *   exura sio "?"         the same, and the player chooses at every press
 *   say:Label|any text    words of the player's own
 *   action:…              something the client does (gamepad/actions.ts)
 */
export interface Hotkey {
  spell?: SpellDef;
  /** The name or word that goes with the spell. */
  name?: string;
  /** Choose the name at every press. */
  ask: boolean;
  /** Said as it is. */
  text?: string;
  /** What lists call it. */
  label: string;
  /** The few letters on the button's picture. */
  tag?: string;
}

const known = new Map<string, Hotkey>();

export const withName = (words: string, name: string): string => `${words} "${name.replaceAll('"', '').trim()}"`;
export const askEachTime = (words: string): string => withName(words, '?');
export const sayHotkey = (label: string, text: string): string => `say:${label.replaceAll('|', '').trim()}|${text.trim()}`;

function read(binding: string): Hotkey {
  if (binding.startsWith('say:') && binding.includes('|')) {
    const at = binding.indexOf('|'), text = binding.slice(at + 1), label = binding.slice(4, at) || text;
    return { ask: false, text, label, tag: label };
  }
  const [, words, name] = /^(.*?) "([^"]*)"?$/.exec(binding) ?? [undefined, binding, undefined];
  const spell = spellByWords(words), ask = name === '?';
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
export const oncePerPress = ({ text, ask }: Hotkey): boolean => text !== undefined || ask;
