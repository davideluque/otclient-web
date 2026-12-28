const SIDE = 256;
const CELLS = SIDE * SIDE;
const UNSEEN = 255;

export function chunkKey(x: number, y: number, z: number): number {
  return (z * SIDE + (y >>> 8)) * SIDE + (x >>> 8);
}

export function encodeChunk(cells: Uint8Array): Uint8Array {
  const runs: number[] = [];
  for (let i = 0; i < cells.length;) {
    const start = i++;
    while (i < cells.length && i-start < 65535 && cells[i] === cells[start]) i++;
    const count = i-start;
    runs.push(count & 255,count >>> 8,cells[start]);
  }
  return Uint8Array.from(runs);
}

export function decodeChunk(runs: Uint8Array): Uint8Array | null {
  if (runs.length % 3 || runs.length > CELLS*3) return null;
  const cells = new Uint8Array(CELLS);
  let offset = 0;
  for (let i = 0; i < runs.length; i += 3) {
    const length = runs[i] + runs[i+1]*256;
    if (!length || offset+length > CELLS) return null;
    cells.fill(runs[i+2],offset,offset+length);
    offset += length;
  }
  return offset === CELLS ? cells : null;
}

/** Per-world cap on stored chunks and per-chunk cap on encoded bytes. A 256x256 chunk is at most
 * 192 KB run-length encoded in theory; real maps are a few KB, so anything bigger is not worth keeping. */
export const MAX_STORED_CHUNKS = 1024;
export const MAX_CHUNK_BYTES = 16384;
/** In-memory chunks kept once storage is working (64 KB each); farther clean chunks reload from storage. */
export const MAX_RESIDENT_CHUNKS = 48;

/** Storage key for one world as seen by one character on one server. Undefined when it cannot be derived. */
export function exploredMapKey(proxyUrl: string, character: { name: string; worldName: string; worldIp: string; worldPort: number } | null): string | undefined {
  if (!character) return undefined;
  try {
    const endpoint = new URL(proxyUrl);
    return JSON.stringify([endpoint.host,endpoint.pathname,character.worldIp,character.worldPort,character.worldName,character.name]);
  } catch { return undefined; }
}

type Updates = Map<number,Map<number,number>>;

export class ExploredMap {
  private chunks = new Map<number,Uint8Array>();
  private dirty: Updates = new Map();
  /** Bumps whenever a painted colour can differ: a cell changed, a stored chunk loaded, or the map cleared. */
  revision = 0;
  /** The revision at which each chunk last changed, for pictures of whole chunks. */
  private changedAt = new Map<number,number>();
  /** The cells of one chunk, 256 a row, and when they last changed. 255 is unseen. */
  chunk(key: number): {cells: Uint8Array; revision: number} | null {
    const cells = this.chunks.get(key);
    return cells ? {cells,revision:this.changedAt.get(key) ?? 0} : null;
  }

  get(x: number,y: number,z: number): number | null {
    if (x < 0 || y < 0 || x > 65535 || y > 65535) return null;
    const value = this.chunks.get(chunkKey(x,y,z))?.[(y & 255)*SIDE+(x & 255)];
    return value === undefined || value === UNSEEN ? null : value;
  }

  set(x: number,y: number,z: number,color: number): void {
    const key = chunkKey(x,y,z), index = (y & 255)*SIDE+(x & 255);
    let cells = this.chunks.get(key);
    if (!cells) { cells = new Uint8Array(CELLS).fill(UNSEEN); this.chunks.set(key,cells); }
    if (cells[index] === color) return;
    cells[index] = color;
    this.changedAt.set(key,++this.revision);
    let changes = this.dirty.get(key);
    if (!changes) { changes = new Map(); this.dirty.set(key,changes); }
    changes.set(index,color);
  }

  load(key: number, cells: Uint8Array): void {
    this.changedAt.set(key,++this.revision);
    const live = this.chunks.get(key);
    if (!live) { this.chunks.set(key,cells); return; }
    for (let i=0; i<CELLS; i++) if (live[i] === UNSEEN) live[i] = cells[i];
  }

  retryCurrent(edits: Updates): void {
    for (const [key,changes] of edits) {
      const live = this.chunks.get(key);
      if (!live) continue;
      let dirty = this.dirty.get(key);
      if (!dirty) { dirty = new Map(); this.dirty.set(key,dirty); }
      for (const i of changes.keys()) dirty.set(i,live[i]);
    }
  }

  takeChanges(): Updates {
    const changes = this.dirty;
    this.dirty = new Map();
    return changes;
  }

  clear(): void { this.chunks.clear(); this.changedAt.clear(); this.dirty.clear(); this.revision++; }

  /** Drop clean chunks farthest from `center` until at most `max` remain, never those in `keep`. Returns the dropped keys. */
  trim(max: number, center: number, keep?: ReadonlySet<number>): number[] {
    if (this.chunks.size <= max) return [];
    const distance = (key: number) => {
      const dx = (key % SIDE) - (center % SIDE), dy = (Math.floor(key / SIDE) % SIDE) - (Math.floor(center / SIDE) % SIDE);
      return Math.abs(Math.floor(key / CELLS) - Math.floor(center / CELLS)) * 1000 + dx*dx + dy*dy;
    };
    const candidates = [...this.chunks.keys()].filter(key => !this.dirty.has(key) && !keep?.has(key)).sort((a,b) => distance(b)-distance(a));
    const dropped: number[] = [];
    for (const key of candidates) {
      if (this.chunks.size <= max) break;
      this.chunks.delete(key); dropped.push(key);
    }
    return dropped;
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const request = indexedDB.open('otclient-explored-map',1);
      request.onupgradeneeded = () => request.result.createObjectStore('chunks');
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    } catch { resolve(null); }
  });
}

/** Read/modify/write each changed chunk in one IDB transaction so concurrent tabs retain each other's tiles. */
export function bindMapStorage(world: string, map: ExploredMap) {
  const database = openDatabase();
  /** Every chunk asked for, with the end of its read, and those whose read ended. */
  const requested = new Map<number,Promise<void>>();
  const settled = new Set<number>();
  let generation = 0;

  let epoch = 0;
  let disabled = false;
  let ready = false;
  /** Set once the stored epoch has been read, so forget() can open its transaction synchronously. */
  let opened: IDBDatabase | null = null;
  const epochKey = [world,-1];
  let serial: Promise<void> = database.then(db => new Promise<void>(resolve => {
    // No database this session: stop asking, so loads return straight away instead of queueing.
    if (!db) { disabled = true; resolve(); return; }
    ready = true;
    try {
      const read = db.transaction('chunks').objectStore('chunks').get(epochKey);
      read.onsuccess = () => { epoch = Number(read.result) || 0; opened = db; resolve(); };
      read.onerror = () => { disabled = true; resolve(); };
    } catch { disabled = true; resolve(); }
  }));

  function reconcileEpoch(value: unknown): boolean {
    const current = Number(value) || 0;
    if (current === epoch) return true;
    epoch = current;
    generation++;
    map.clear();
    requested.clear(); settled.clear();
    return false;
  }
  /** Resolves when the chunk was read, or cannot be. */
  function load(key: number): Promise<void> {
    if (disabled) return Promise.resolve();
    let reading = requested.get(key);
    if (!reading) requested.set(key,reading = read(key));
    return reading;
  }
  async function read(key: number) {
    const version = generation;
    // Every path that did not read the chunk unmarks it so a later tick asks again. A key left
    // marked was never re-read that session and its explored tiles stayed black (#625). A newer
    // generation already cleared the map, so a stale load must not touch it.
    const retry = () => { if (version === generation) requested.delete(key); };
    await serial;
    const db = await database;
    if (!db || disabled || version !== generation) { retry(); return; }
    await new Promise<void>(resolve => {
      try {
        const store = db.transaction('chunks').objectStore('chunks');
        const marker = store.get(epochKey);
        const stored = store.get([world,key]);
        stored.onsuccess = () => {
          // reconcileEpoch clears `requested` itself when another tab forgot this world.
          if (version === generation && reconcileEpoch(marker.result)) {
            settled.add(key);
            const cells = stored.result instanceof Uint8Array ? decodeChunk(stored.result) : null;
            if (cells) map.load(key,cells);
          }
          resolve();
        };
        stored.onerror = () => { retry(); resolve(); };
      } catch { retry(); resolve(); }
    });
  }

  function flush() {
    const edits = map.takeChanges();
    if (!edits.size || disabled) return serial;
    const version = generation;
    serial = serial.then(async () => {
      const db = await database;
      if (!db || disabled || version !== generation) return;
      await new Promise<void>(resolve => {
        try {
          const transaction = db.transaction('chunks','readwrite');
          const store = transaction.objectStore('chunks');
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => {
            // A full or refused store will not recover this session: stop writing instead of retrying forever.
            if (transaction.error?.name === 'QuotaExceededError') disabled = true;
            else if (version === generation) {
              // Re-read each current cell so failed writes cannot supersede newer edits.
              map.retryCurrent(edits);
            }
            resolve();
          };
          const marker = store.get(epochKey);
          const stored = store.count(IDBKeyRange.bound([world,0],[world,Number.MAX_SAFE_INTEGER]));
          marker.onsuccess = () => {
            // Version first: after a local forget() this older transaction reads the old marker,
            // which must not be mistaken for another tab's forget.
            if (version !== generation || !reconcileEpoch(marker.result)) return;
            stored.onsuccess = () => {
              let room = MAX_STORED_CHUNKS - stored.result;
              for (const [key,changes] of edits) {
                const id = [world,key];
                const read = store.get(id);
                read.onsuccess = () => {
                  const exists = read.result instanceof Uint8Array;
                  const saved = exists ? decodeChunk(read.result) : null;
                  if (!saved && !exists) { if (room <= 0) return; room--; }
                  const cells = saved ?? new Uint8Array(CELLS).fill(UNSEEN);
                  for (const [i,color] of changes) cells[i] = color;
                  const data = encodeChunk(cells);
                  if (data.byteLength <= MAX_CHUNK_BYTES) store.put(data,id);
                };
              }
            };
          };
        } catch { if (version === generation) map.retryCurrent(edits); resolve(); }
      });
    });
    return serial;
  }

  function erase(db: IDBDatabase) {
    return new Promise<boolean>(resolve => {
      try {
        const tx = db.transaction('chunks','readwrite'), store = tx.objectStore('chunks');
        tx.oncomplete = () => { disabled = false; resolve(true); };
        tx.onabort = () => { disabled = true; resolve(false); };
        // Markers are only compared for equality, so a timestamp needs no read of the old one.
        epoch = Math.max(Date.now(),epoch+1);
        store.put(epoch,epochKey);
        store.delete(IDBKeyRange.bound([world,0],[world,Number.MAX_SAFE_INTEGER]));
        tx.commit?.();
      } catch { disabled = true; resolve(false); }
    });
  }

  /** False when what is stored could not be removed. Without a database nothing is stored. */
  function forget(): Promise<boolean> {
    generation++;
    map.clear();
    requested.clear(); settled.clear();
    // The player may reload or close straight after forgetting, which drops anything still queued
    // behind a promise. With the database open, hand the whole delete to IndexedDB before returning;
    // it runs after any write transaction already created, and queued flushes skip on `generation`.
    const erased = opened ? erase(opened) : serial.then(async () => { const db = await database; return !db || erase(db); });
    serial = Promise.all([serial,erased]).then(() => {});
    return erased;
  }

  /** Unmark chunks the map dropped so they can be read back when the player returns. */
  function release(keys: number[]) { for (const key of keys) { requested.delete(key); settled.delete(key); } }

  return {load,flush,forget,release,
    /** True once the database opened and has not been disabled by an error. */
    get active() { return ready && !disabled; },
    /** Is all that is stored of this chunk in the map? */
    settled: (key: number) => disabled || settled.has(key),
    close() {
    void flush().then(async () => { (await database)?.close(); });
  }};
}
