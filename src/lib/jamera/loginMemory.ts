/**
 * What this device remembers for coming back. The saved login is plain text in the page's own
 * storage: the player turns it on, is told so, and turning it off erases it.
 */
import type { PlayerOutfit } from '../net/common/types';

const ACCOUNT = 'otclient.tv.account', PASSWORD = 'otclient.tv.password', PLAYED = 'otclient.characters';
const MOST_CHARACTERS = 30;

export interface SavedLogin {
  account: string;
  password: string | null;
}

/** Six small numbers, or it was not saved by this client. */
const isLook = (look: unknown): boolean => typeof look === 'object' && look !== null && Number.isInteger((look as PlayerOutfit).lookType)
  && Object.values(look).every(part => Number.isInteger(part));

/** A character played on this device, with what was last seen of it. */
export interface PlayedCharacter { name: string; world: string; server?: string; level?: number; look?: PlayerOutfit }

/** Each function's `server` is a second server of the page: its login is kept apart. */
const keyFor = (key: string, server?: string): string => server ? key + '.' + server : key;

export function loadLogin(server?: string): SavedLogin | null {
  try {
    const account = localStorage.getItem(keyFor(ACCOUNT, server));
    if (account === null) return null;
    return { account, password: localStorage.getItem(keyFor(PASSWORD, server)) };
  } catch { return null; }
}

export function saveLogin({ account, password }: SavedLogin, server?: string): void {
  try {
    localStorage.setItem(keyFor(ACCOUNT, server), account);
    if (password === null) localStorage.removeItem(keyFor(PASSWORD, server));
    else localStorage.setItem(keyFor(PASSWORD, server), password);
  } catch { /* Storage disabled: the player types it again. */ }
}

export function forgetLogin(server?: string): void {
  try {
    localStorage.removeItem(keyFor(PASSWORD, server));
    localStorage.removeItem(keyFor(ACCOUNT, server));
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

/** Nobody's name stays on the login page of this server. */
export function forgetPlayed(server: string): void {
  try { localStorage.setItem(PLAYED, JSON.stringify(loadPlayed().filter(c => c.server !== server))); } catch { /* Nothing was saved. */ }
}

/** Moves the character to the front and keeps what is known and not said again. */
export function rememberPlayed(character: PlayedCharacter): void {
  const all = loadPlayed();
  const known = all.find(c => same(c, character));
  const next = [{ ...known, ...character }, ...all.filter(c => c !== known)].slice(0, MOST_CHARACTERS);
  try { localStorage.setItem(PLAYED, JSON.stringify(next)); } catch { /* The list then has no "Last played". */ }
}
