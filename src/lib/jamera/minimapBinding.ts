import { createMinimap, minimapIndexToRgb, type MinimapHandle } from '../minimap';
import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';

/**
 * Live minimap: colors come from the .dat MinimapColor attribute of the
 * topmost flagged item on each known tile (the original client's
 * automap source). Checks on a timer rather than world.onChange — the
 * renderer owns that single slot — and repaints only when the view
 * could have changed.
 */
export interface MinimapBindingHandle {
  /** The component, exposed for the Settings visibility toggle. */
  readonly minimap: MinimapHandle;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  destroy(): void;
}

const REFRESH_MS = 400;

export function bindMinimap(
  world: GameWorld,
  datIndex: () => Map<number, ThingType> | null,
  parent: HTMLElement = document.body,
): MinimapBindingHandle {
  const colorCache = new Map<number, number | null>();
  let visible = true;

  const itemColor = (id: number): number | null => {
    const cached = colorCache.get(id);
    if (cached !== undefined) return cached;
    // Don't cache misses while the .dat hasn't loaded — ids first seen
    // pre-atlas would otherwise stay black for the whole session.
    const dat = datIndex();
    if (!dat) return null;
    const attr = dat.get(id)?.attrs.get(DatAttr.MinimapColor);
    const c = typeof attr === 'number' ? minimapIndexToRgb(attr) : null;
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
      const tile = world.getTile(x, y, z);
      if (!tile) return null;
      // Topmost flagged item wins, like the original automap.
      for (let i = tile.items.length - 1; i >= 0; i--) {
        const c = itemColor(tile.items[i].id);
        if (c !== null) return c;
      }
      return null;
    },
  }, parent);

  // A repaint reads only the center, the known tiles and the .dat colors, so
  // skip it while none of them changed. Standing still that saves 3,249 tile
  // lookups and a canvas upload every 400 ms; on software GL those identical
  // uploads stalled the page for seconds behind the WebGL world.
  let paintedKey = '';
  const timer = setInterval(() => {
    if (!visible) return;
    const key = `${world.playerX}:${world.playerY}:${world.playerZ}:${world.tileRevision}:${datIndex() !== null}`;
    if (key === paintedKey) return;
    paintedKey = key;
    minimap.refresh();
  }, REFRESH_MS);

  return {
    minimap,
    get visible() { return visible; },
    setVisible: (v) => {
      visible = v;
      minimap.setVisible(v);
    },
    destroy: () => {
      clearInterval(timer);
      minimap.destroy();
    },
  };
}
