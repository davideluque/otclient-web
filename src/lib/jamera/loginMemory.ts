/**
 * What this device remembers for coming back. The saved login is plain text in the page's own
 * storage: the player turns it on, is told so, and turning it off erases it.
 */
import type { PlayerOutfit } from '../net/common/types';

const ACCOUNT = 'jamera.tv.account', PASSWORD = 'jamera.tv.password', CHARACTER = 'jamera.tv.character', PLAYED = 'jamera.characters';
const MOST_CHARACTERS = 30;

export interface SavedLogin {
  account: string;
  password: string | null;
  /** Who this account played last, and on which server. */
  character: PlayedCharacter | null;
}

/** Six small numbers, or it was not saved by this client. */
const isLook = (look: unknown): boolean => typeof look === 'object' && look !== null && Number.isInteger((look as PlayerOutfit).lookType)
  && Object.values(look).every(part => Number.isInteger(part));

/** A character played on this device, with what was last seen of it. */
export interface PlayedCharacter { name: string; world: string; server?: string; level?: number; look?: PlayerOutfit }

export function loadLogin(): SavedLogin | null {
  try {
    const account = localStorage.getItem(ACCOUNT);
    if (account === null) return null;
    let character = null;
    try {
      const saved = JSON.parse(localStorage.getItem(CHARACTER) ?? 'null');
      if (typeof saved?.name === 'string' && typeof saved.world === 'string') character = saved;
    } catch { /* Then there is nobody to continue as. */ }
    return { account, password: localStorage.getItem(PASSWORD), character };
  } catch { return null; }
}

export function saveLogin({ account, password, character }: SavedLogin): void {
  try {
    localStorage.setItem(ACCOUNT, account);
    if (password === null) localStorage.removeItem(PASSWORD);
    else localStorage.setItem(PASSWORD, password);
    if (character) localStorage.setItem(CHARACTER, JSON.stringify(character));
    else localStorage.removeItem(CHARACTER);
  } catch { /* Storage disabled: the player types it again. */ }
}

export function forgetLogin(): void {
  try {
    localStorage.removeItem(PASSWORD);
    localStorage.removeItem(ACCOUNT);
    localStorage.removeItem(CHARACTER);
  } catch { /* Nothing was saved. */ }
}

const same = (a: PlayedCharacter, b: PlayedCharacter) => a.name === b.name && a.world === b.world && a.server === b.server;

/** The last played first. */
export function loadPlayed(): PlayedCharacter[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PLAYED) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((c): c is PlayedCharacter => typeof c?.name === 'string' && typeof c.world === 'string'
      && (c.level === undefined || Number.isInteger(c.level)) && (c.look === undefined || isLook(c.look)));
  } catch { return []; }
}

/** Moves the character to the front and keeps what is known and not said again. */
export function rememberPlayed(character: PlayedCharacter): void {
  const all = loadPlayed();
  const known = all.find(c => same(c, character));
  const next = [{ ...known, ...character }, ...all.filter(c => c !== known)].slice(0, MOST_CHARACTERS);
  try { localStorage.setItem(PLAYED, JSON.stringify(next)); } catch { /* The list then has no "Last played". */ }
}
