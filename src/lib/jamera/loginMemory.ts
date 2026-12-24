/**
 * What this device remembers for coming back. The saved login is plain text in the page's own
 * storage: the player turns it on, is told so, and turning it off erases it.
 */
const ACCOUNT = 'jamera.tv.account', PASSWORD = 'jamera.tv.password', PLAYED = 'jamera.characters';
const MOST_CHARACTERS = 30;

export interface SavedLogin { account: string; password: string | null }

/** A character played on this device, with what was last seen of it. */
export interface PlayedCharacter { name: string; world: string; level?: number }

export function loadLogin(): SavedLogin | null {
  try {
    const account = localStorage.getItem(ACCOUNT);
    return account === null ? null : { account, password: localStorage.getItem(PASSWORD) };
  } catch { return null; }
}

export function saveLogin({ account, password }: SavedLogin): void {
  try {
    localStorage.setItem(ACCOUNT, account);
    if (password === null) localStorage.removeItem(PASSWORD);
    else localStorage.setItem(PASSWORD, password);
  } catch { /* Storage disabled: the player types it again. */ }
}

export function forgetLogin(): void {
  try {
    localStorage.removeItem(PASSWORD);
    localStorage.removeItem(ACCOUNT);
  } catch { /* Nothing was saved. */ }
}

const same = (a: PlayedCharacter, b: PlayedCharacter) => a.name === b.name && a.world === b.world;

/** The last played first. */
export function loadPlayed(): PlayedCharacter[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PLAYED) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((c): c is PlayedCharacter => typeof c?.name === 'string' && typeof c.world === 'string'
      && (c.level === undefined || Number.isInteger(c.level)));
  } catch { return []; }
}

/** Moves the character to the front and keeps what is known and not said again. */
export function rememberPlayed(character: PlayedCharacter): void {
  const all = loadPlayed();
  const known = all.find(c => same(c, character));
  const next = [{ ...known, ...character }, ...all.filter(c => c !== known)].slice(0, MOST_CHARACTERS);
  try { localStorage.setItem(PLAYED, JSON.stringify(next)); } catch { /* The list then has no "Last played". */ }
}
