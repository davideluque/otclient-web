/**
 * Which sprite sheets the last picture of each character was drawn from (#847). A character comes
 * back where it left, so these are loaded before the game connection opens: the world is then
 * complete in its first frame, and the character never stands in it unseen.
 */
import type { PictureNeed } from './streamingAtlas';

const KEY = 'otclient.placePictures';
const MOST_CHARACTERS = 8;

export interface PlaceOwner { server: string; world: string; name: string }
interface Saved extends PlaceOwner { need: PictureNeed }

const sheets = (list: unknown): number[] => Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n) && n >= 0) : [];

/** The newest first. Whatever else is in storage is dropped. */
function load(): Saved[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((entry: Partial<Saved> | null) => {
      if (!entry || typeof entry !== 'object') return [];
      const { server, world, name, need } = entry;
      if (typeof server !== 'string' || typeof world !== 'string' || typeof name !== 'string' || typeof need?.set !== 'string') return [];
      return [{ server, world, name, need: { set: need.set, textures: sheets(need.textures), images: sheets(need.images) } }];
    });
  } catch { return []; }
}

const same = (a: PlaceOwner, b: PlaceOwner) => a.name === b.name && a.world === b.world && a.server === b.server;

export function rememberPlacePicture(who: PlaceOwner, need: PictureNeed): void {
  if (need.textures.length + need.images.length === 0) return;
  try {
    const { server, world, name } = who;
    const kept = [{ server, world, name, need }, ...load().filter(other => !same(other, who))].slice(0, MOST_CHARACTERS);
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch { /* Storage disabled or full: the pictures load after entering, as before. */ }
}

/**
 * This character's last picture. One that was never played on this device gets the newest of its
 * world: new characters start in the same few places, and much of a town is the same sheets.
 */
export function recallPlacePicture(who: PlaceOwner): PictureNeed | null {
  const saved = load();
  const found = saved.find(other => same(other, who)) ?? saved.find(other => other.server === who.server && other.world === who.world);
  return found?.need ?? null;
}

/** Nothing more arrived for this long: enter anyway. What is missing loads in the world, as it did before. */
const STALLED_MS = 8000;
const CHECK_MS = 50;

/**
 * Loads a remembered picture and says how far it is. Resolves true when all of it is there, false
 * when it stood still for too long or `cancelled` says nobody waits for it any more. It never
 * rejects, and it always ends: a picture must not keep anybody out.
 */
export async function loadPlacePicture(
  stream: { preload(need: PictureNeed): { ready: number; needed: number } },
  need: PictureNeed,
  report: (progress: string) => void,
  cancelled: () => boolean = () => false,
): Promise<boolean> {
  // Memory that is full can let a loaded sheet go again. Only a new best counts as progress.
  let most = -1;
  let movedAt = performance.now();
  for (;;) {
    if (cancelled()) return false;
    const { ready, needed } = stream.preload(need);
    if (ready >= needed) return true;
    if (ready > most) {
      most = ready;
      movedAt = performance.now();
      report(`Loading pictures… ${ready} of ${needed}`);
    }
    if (performance.now() - movedAt > STALLED_MS) return false;
    await new Promise((resolve) => setTimeout(resolve, CHECK_MS));
  }
}
