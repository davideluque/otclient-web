/** The whole map of the server under what the player explored (#957). It never becomes part of the player's own map. */
import { chunkKey } from '../exploredMap';
import { PART_SIDE, readWholeMap, unpackFloor, WHOLE_MAP } from '../wholeMap';

/** Decoded parts that stay in memory, 256 KiB each. There are more only while more are in view. */
export const MAX_DECODED = 16;

export interface WholeMap {
  /** Does the host have the files? It is asked again until it has. */
  find(): Promise<boolean>;
  /** `changed`: there is more to draw. `failed`: a floor, or a part of it, cannot be shown. */
  open(changed: () => void, failed: () => void): WholeMapLayer;
}
export interface WholeMapLayer {
  /** What is in view now, as keys of exploredMap.ts, all on floor `z`. Nothing of another floor stays. */
  view(z: number, keys: readonly number[]): void;
  /** The picture of 256 by 256 tiles, once it is there. */
  part(key: number): ImageBitmap | null;
  close(): void;
}

/** A floor in view. An answer that comes late finds its own floor, never the one in view by then. */
interface Floor {
  z: number;
  request: AbortController;
  /** As in the file. */
  parts: Map<number, Uint8Array>;
  decoded: Map<number, ImageBitmap>;
  decoding: boolean;
}

/** `folder`: where the graphics are, with a slash at the end. */
export function createWholeMap(folder: string): WholeMap {
  let files: ReadonlyMap<number, string> | null = null;
  /** One question at a time: an older answer must not take the place of a newer one. */
  let asking: Promise<boolean> | null = null;

  async function find(): Promise<boolean> {
    if (files) return true;
    if (typeof createImageBitmap !== 'function') return false;
    asking ??= ask().finally(() => { asking = null; });
    return asking;
  }
  async function ask(): Promise<boolean> {
    try {
      const answer = await fetch(folder + WHOLE_MAP, { cache: 'no-cache' });
      if (answer.ok) files = readWholeMap(await answer.json());
    } catch { /* Offline, or a page instead of the file. */ }
    return files !== null;
  }

  /** Null where the map has nothing on this floor. */
  async function load(z: number, signal: AbortSignal): Promise<Uint8Array | null> {
    if (!await find()) throw new Error('No whole map');
    const file = files?.get(z);
    if (!file) return null;
    const answer = await fetch(folder + file, { signal });
    if (!answer.ok) {
      files = null; // The host may have a new map, with other names.
      throw new Error(`HTTP ${answer.status}`);
    }
    return new Uint8Array(await answer.arrayBuffer());
  }

  function open(changed: () => void, failed: () => void): WholeMapLayer {
    let floor: Floor | null = null, wanted: readonly number[] = [];

    function drop(): void {
      floor?.request.abort();
      floor?.decoded.forEach(picture => picture.close());
      floor?.parts.clear(); // A picture still on its way must not hold the whole file.
      floor = null;
    }
    async function start(mine: Floor): Promise<void> {
      try {
        const bytes = await load(mine.z, mine.request.signal);
        if (floor !== mine) return;
        for (const { column, row, png } of bytes ? unpackFloor(bytes) : []) mine.parts.set(chunkKey(column * PART_SIDE, row * PART_SIDE, mine.z), png);
      } catch {
        if (floor === mine) failed();
        return;
      }
      void decode(mine);
    }
    /** One after the other, so that a weak device never has many at once, and always one that is still in view. */
    async function decode(mine: Floor): Promise<void> {
      if (mine.decoding) return;
      mine.decoding = true;
      for (;;) {
        const key = wanted.find(key => mine.parts.has(key) && !mine.decoded.has(key));
        if (key === undefined) break;
        const picture = await createImageBitmap(new Blob([mine.parts.get(key) as BlobPart], { type: 'image/png' })).catch(() => null);
        if (floor !== mine) { picture?.close(); return; }
        if (!picture) { mine.parts.delete(key); failed(); continue; }
        mine.decoded.set(key, picture);
        trim(mine.decoded);
        changed();
      }
      mine.decoding = false;
    }
    function trim(decoded: Map<number, ImageBitmap>): void {
      for (const [key, picture] of decoded) {
        if (decoded.size <= MAX_DECODED) return;
        if (wanted.includes(key)) continue;
        picture.close();
        decoded.delete(key);
      }
    }

    return {
      view(z, keys) {
        wanted = keys;
        if (floor?.z === z) { trim(floor.decoded); void decode(floor); return; }
        drop();
        floor = { z, request: new AbortController(), parts: new Map(), decoded: new Map(), decoding: false };
        void start(floor);
      },
      part: key => floor?.decoded.get(key) ?? null,
      close: drop,
    };
  }
  return { find, open };
}
