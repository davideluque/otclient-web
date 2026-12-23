import { ExploredMap, MAX_RESIDENT_CHUNKS, bindMapStorage, chunkKey } from '../exploredMap';
import type { WirePosition } from '../net/common/types';
import { createMinimap, minimapIndexToRgb, type MinimapHandle } from '../minimap';
import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';
import { inSpan } from '../frameSpans';

/** Capture changed tile colours in batches. The minimap paints from one-byte
 * chunk data independently of live tiles and IndexedDB availability.
 */
export interface MinimapBindingHandle {
  /** The component, exposed for the Settings visibility toggle. */
  readonly minimap: MinimapHandle;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  forget(): void;
  destroy(): void;
}

const REFRESH_MS = 400;
/** Storage writes are batched: at most one flush per interval, plus one when the page hides or closes. */
export const FLUSH_MS = 10000;

export function bindMinimap(
  world: GameWorld,
  datIndex: () => Map<number, ThingType> | null,
  parent: HTMLElement = document.body,
  worldKey?: string,
): MinimapBindingHandle {
  const colorCache = new Map<number, number | null>();
  let visible = true;
  const explored = new ExploredMap();
  const storage = worldKey ? bindMapStorage(worldKey,explored) : null;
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
    // Settings' "Show minimap" row reads `visible` back live, so the ✕
    // and the toggle stay in sync through the same flag.
    onClose: () => {
      visible = false;
      minimap.setVisible(false);
    },
    getCenter: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }),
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
    if (!datIndex()) return;
    if (world.playerCreatureId && (world.playerX !== lastX || world.playerY !== lastY || world.playerZ !== lastZ)) captureViewport();
    for (const {p,removed} of pending.values()) {
      const items = world.getTile(p.x,p.y,p.z)?.items;
      // A tile the server has not sent is unknown, not black: never overwrite what was explored.
      // One the server explicitly emptied is known to be bare, so it paints black like before.
      if (!items) { if (removed) explored.set(p.x,p.y,p.z,0); continue; }
      let color: number | null = null;
      for (let i=items.length-1;i>=0 && color===null;i--) color = itemColor(items[i].id);
      explored.set(p.x,p.y,p.z,color ?? 0);
    }
    pending.clear();
  }
  let paintedKey = '';
  let lastFlush = Date.now();
  function save() { capture(); lastFlush = Date.now(); void storage?.flush(); }
  function hidden() { if (document.hidden) save(); }
  document.addEventListener('visibilitychange',hidden);
  window.addEventListener('pagehide',save);
  const timer = setInterval(() => inSpan('minimap', () => {
    capture();
    if (storage && visible) {
      for (const x of [world.playerX-28,world.playerX+28]) for (const y of [world.playerY-28,world.playerY+28]) {
        if (x >= 0 && y >= 0 && x <= 65535 && y <= 65535) void storage.load(chunkKey(x,y,world.playerZ));
      }
    }
    // Repaint only when the picture can differ: the center moved or an explored colour
    // changed (a captured tile, a chunk loaded from storage, a forget). Each repaint is a
    // canvas upload, so an identical one every 400 ms is wasted work.
    if (visible) {
      const key = `${world.playerX}:${world.playerY}:${world.playerZ}:${explored.revision}:${datIndex() !== null}`;
      if (key !== paintedKey) { paintedKey = key; minimap.refresh(); }
    }
    if (storage && Date.now() - lastFlush >= FLUSH_MS) { lastFlush = Date.now(); void storage.flush(); }
    if (storage?.active) storage.release(explored.trim(MAX_RESIDENT_CHUNKS,chunkKey(world.playerX,world.playerY,world.playerZ)));
  }), REFRESH_MS);

  return {
    minimap,
    get visible() { return visible; },
    setVisible: (v) => {
      visible = v;
      minimap.setVisible(v);
    },
    forget: () => {
      pending.clear();
      if (storage) void storage.forget();
      else explored.clear();
      captureViewport();
      capture();
      minimap.refresh();
    },
    destroy: () => {
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',save);
      world.onMapTileChanged = undefined;
      capture();
      storage?.close();
      clearInterval(timer);
      minimap.destroy();
    },
  };
}
