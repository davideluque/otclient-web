import { asciiJson, type KeptParts } from '../characterStore';

const key = 'jamera.pad.phrases';
/** The character whose phrases these are. What this device had before that is where each one starts. */
let who = '';
export function usePhrasesOf(id: string | undefined): void { who = id ?? ''; }
const own = (id: string): string => id ? key + ':' + id : key;

/** The words players say most, for the first row of the controller's keyboard in a chat. */
export const quickWords = ['hi', 'bye', 'yes', 'no', 'thanks', '?', 'ok', 'sorry', 'lol', 'gz', 'wait', 'help', 'trade'];

export function savedPhrases(id = who): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(own(id)) ?? (localStorage.getItem(key) || '[]'));
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
  } catch { return []; }
}
export function savePhrases(phrases: readonly string[], id = who): void {
  try { localStorage.setItem(own(id), JSON.stringify(phrases)); } catch { /* Session storage may be unavailable. */ }
}

/** The phrases of a character as the server keeps them (#965). */
export const keptPhrases = (id: string): KeptParts => ({
  tooLong: 'Your quick phrases are too long for the server together, so they stay on this device only.',
  read() {
    const phrases = savedPhrases(id);
    let chosen = phrases.length > 0;
    try { chosen ||= localStorage.getItem(own(id)) !== null; } catch { /* Then nothing is kept here. */ }
    return { phrases: chosen ? asciiJson(phrases) : '' };
  },
  write({ phrases }) {
    try {
      const theirs: unknown = JSON.parse(phrases || '[]');
      if (Array.isArray(theirs)) savePhrases(theirs.filter((one): one is string => typeof one === 'string'), id);
    } catch { /* The ones from here stay. */ }
  },
});
