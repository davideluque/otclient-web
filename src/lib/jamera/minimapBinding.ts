import { ExploredMap, MAX_RESIDENT_CHUNKS, bindMapStorage, chunkKey } from '../exploredMap';
import type { WirePosition } from '../net/common/types';
import { createMinimap, minimapIndexToRgb, type MinimapHandle, type MinimapOptions } from '../minimap';
import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';
import { inSpan } from '../frameSpans';
import { Ground } from '../mapRoute';
import { isWorldTileWalkable, tileFloorChanges } from './autowalk';

/** Capture changed tile colours in batches. The minimap paints from one-byte
 * chunk data independently of live tiles and IndexedDB availability.
 */
export interface MapMemory {
  /** The remembered colours, 256 by 256 tiles at a time (exploredMap.ts `chunkKey`). */
  chunk(key: number): { cells: Uint8Array; revision: number } | null;
  readonly revision: number;
  /** Can the player walk here, as far as they remember? A tile never seen is blocked. */
  ground(x: number, y: number, z: number): Ground;
  seen(x: number, y: number, z: number): boolean;
  /** Brings these chunks back from storage; resolves when they are there. */
  need(keys: readonly number[]): Promise<void>;
  /** These chunks are on screen now: they stay. */
  view(keys: ReadonlySet<number> | undefined): void;
  /** False while something remembered about this chunk is still in storage. */
  ready(key: number): boolean;
  /** While the large map is open or its walk goes on, chunks far from the player stay in memory. */
  hold(who: 'map' | 'walk', on: boolean): void;
}

/** The map colours of walls, mountains, trees, swamp, water and lava, for what was explored before walkability was remembered. */
const BLOCKING_COLOURS: ReadonlySet<number> = new Set([0, 12, 30, 40, 51, 86, 114, 186, 192, 207]);
/** Stairs, holes and ladders. */
const FLOOR_CHANGE_COLOUR = 210;

export interface MinimapBindingHandle {
  /** What was explored, for the large map (#777). */
  readonly memory: MapMemory;
  /** The component, exposed for the Settings visibility toggle. */
  readonly minimap: MinimapHandle;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  /** False when what is stored on this device could not be removed. */
  forget(): Promise<boolean>;
  destroy(): void;
}

const REFRESH_MS = 400;
/** With the large map open; as many bytes again for walkability. */
const MAX_HELD_CHUNKS = 128;
/** Storage writes are batched: at most one flush per interval, plus one when the page hides or closes. */
export const FLUSH_MS = 10000;

export function bindMinimap(
  world: GameWorld,
  datIndex: () => Map<number, ThingType> | null,
  parent: HTMLElement = document.body,
  worldKey?: string,
  floorChangeIds: () => Set<number> | undefined = () => undefined,
  actions: Pick<MinimapOptions, 'walkTo' | 'openMap'> = {},
): MinimapBindingHandle {
  const colorCache = new Map<number, number | null>();
  let visible = true;
  const explored = new ExploredMap();
  const storage = worldKey ? bindMapStorage(worldKey,explored) : null;
  const walkable = new ExploredMap();
  const walkStorage = worldKey ? bindMapStorage(worldKey + '#walk',walkable) : null;
  const holding = new Set<'map' | 'walk'>();
  /** Locations to re-read on the next capture; `removed` marks ones the server explicitly emptied. */
  const pending = new Map<number,{p: WirePosition; removed: boolean}>();
  const record = (p: WirePosition, removed = false) => { pending.set((p.z*65536+p.y)*65536+p.x,{p,removed}); };
  world.onMapTileChanged = record;
  for (const tile of world.knownTiles()) record(tile);

  const itemColor = (id: number): number | null => {
    const cached = colorCache.get(id);
    if (cached !== undefined) return cached;
    // Don't cache misses while the .dat hasn't loaded — ids first seen
    // pre-atlas would otherwise stay black for the whole session.
    const dat = datIndex();
    if (!dat) return null;
    const attr = dat.get(id)?.attrs.get(DatAttr.MinimapColor);
    const c = typeof attr === 'number' ? (attr & 255) % 216 : null;
    colorCache.set(id, c);
    return c;
  };

  const minimap = createMinimap({
    ...actions,
    // Settings' "Show minimap" row reads `visible` back live, so the ✕
    // and the toggle stay in sync through the same flag.
    onClose: () => {
      visible = false;
      minimap.setVisible(false);
    },
    getCenter: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ, steps: world.selfSteps }),
    tileColor: (x, y, z) => {
      const value = explored.get(x,y,z);
      return value === null ? null : minimapIndexToRgb(value);
    },
  }, parent);

  let lastX = -1, lastY = -1, lastZ = -1;
  function captureViewport() {
    for (let x=world.playerX-8; x<=world.playerX+9; x++) {
      for (let y=world.playerY-6; y<=world.playerY+7; y++) {
        if (x>=0 && y>=0 && x<=65535 && y<=65535) record({x,y,z:world.playerZ});
      }
    }
    lastX=world.playerX; lastY=world.playerY; lastZ=world.playerZ;
  }
  function capture() {
    const dat = datIndex();
    if (!dat) return;
    if (world.playerCreatureId && (world.playerX !== lastX || world.playerY !== lastY || world.playerZ !== lastZ)) captureViewport();
    for (const {p,removed} of pending.values()) {
      const items = world.getTile(p.x,p.y,p.z)?.items;
      // A tile the server has not sent is unknown, not black: never overwrite what was explored.
      // One the server explicitly emptied is known to be bare, so it paints black like before.
      if (!items) { if (removed) { explored.set(p.x,p.y,p.z,0); walkable.set(p.x,p.y,p.z,Ground.Blocked); } continue; }
      let color: number | null = null;
      for (let i=items.length-1;i>=0 && color===null;i--) color = itemColor(items[i].id);
      explored.set(p.x,p.y,p.z,color ?? 0);
      const changes = floorChangeIds();
      walkable.set(p.x,p.y,p.z,!isWorldTileWalkable(world,dat,p.x,p.y,p.z,changes) ? Ground.Blocked
        : tileFloorChanges(world,p.x,p.y,p.z,changes) ? Ground.ChangesFloor : Ground.Free);
    }
    pending.clear();
  }
  let paintedKey = '';
  let lastFlush = Date.now();
  function save() { capture(); lastFlush = Date.now(); void storage?.flush(); void walkStorage?.flush(); }
  function hidden() { if (document.hidden) save(); }
  document.addEventListener('visibilitychange',hidden);
  window.addEventListener('pagehide',save);
  const timer = setInterval(() => inSpan('minimap', () => {
    capture();
    const keep = new Set(viewed);
    // Repaint only when the picture can differ: the center moved or an explored colour
    // changed (a captured tile, a chunk loaded from storage, a forget). Each repaint is a
    // canvas upload, so an identical one every 400 ms is wasted work.
    if (visible) {
      const { center: { x, y, z }, radius } = minimap;
      // Even at the widest zoom the four corners cover every chunk in the picture.
      if (storage) for (const cx of [x-radius,x+radius]) for (const cy of [y-radius,y+radius]) {
        if (cx < 0 || cy < 0 || cx > 65535 || cy > 65535) continue;
        const part = chunkKey(cx,cy,z);
        keep.add(part);
        void storage.load(part);
      }
      const key = [x,y,z,world.playerX,world.playerY,world.playerZ,world.selfSteps,explored.revision,datIndex() !== null].join();
      if (key !== paintedKey) { paintedKey = key; minimap.refresh(); }
    }
    if (storage && Date.now() - lastFlush >= FLUSH_MS) { lastFlush = Date.now(); void storage.flush(); void walkStorage?.flush(); }
    const here = chunkKey(world.playerX,world.playerY,world.playerZ), most = holding.size ? MAX_HELD_CHUNKS : MAX_RESIDENT_CHUNKS;
    if (storage?.active) storage.release(explored.trim(most,here,keep));
    if (walkStorage?.active) walkStorage.release(walkable.trim(most,here,keep));
  }), REFRESH_MS);

  /** What the open map shows, wherever the player is. */
  let viewed: ReadonlySet<number> | undefined;
  const memory: MapMemory = {
    chunk: key => explored.chunk(key),
    get revision() { return explored.revision; },
    seen: (x,y,z) => explored.get(x,y,z) !== null,
    ground: (x,y,z) => {
      const known = walkable.get(x,y,z);
      if (known !== null) return known as Ground;
      const colour = explored.get(x,y,z);
      return colour === null || BLOCKING_COLOURS.has(colour) ? Ground.Blocked : colour === FLOOR_CHANGE_COLOUR ? Ground.ChangesFloor : Ground.Free;
    },
    need: async keys => { await Promise.all(keys.flatMap(key => [storage?.load(key), walkStorage?.load(key)])); },
    ready: key => (!storage || storage.settled(key)) && (!walkStorage || walkStorage.settled(key)),
    view: keys => { viewed = keys; },
    hold: (who, on) => { if (on) holding.add(who); else holding.delete(who); },
  };

  return {
    minimap,
    memory,
    get visible() { return visible; },
    setVisible: (v) => {
      visible = v;
      minimap.setVisible(v);
    },
    forget: async () => {
      pending.clear();
      const stored = [storage?.forget(), walkStorage?.forget()];
      if (!storage) explored.clear();
      if (!walkStorage) walkable.clear();
      captureViewport();
      capture();
      minimap.refresh();
      return (await Promise.all(stored)).every(gone => gone !== false);
    },
    destroy: () => {
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',save);
      world.onMapTileChanged = undefined;
      capture();
      storage?.close();
      walkStorage?.close();
      clearInterval(timer);
      minimap.destroy();
    },
  };
}
