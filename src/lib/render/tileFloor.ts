import { Container, type Texture } from 'pixi.js';
import { tilePositionKey } from '../../constants';
import type { ThingType } from '../dat';
import { renderTile, setItemAnimationFrame, type AnimatedSprite } from '../tileRenderer';
import type { ResolvedTile } from '../tileMap';

// Each unsigned 16-bit map coordinate has three consecutive painter slots:
// tile contents, creatures, and always-on-top items.
const ROW_WIDTH = 0x10000;
export function creatureDrawOrder(row: number, x: number): number {
  // A gliding body overlaps the next row or column until its trailing edge clears it.
  return (Math.ceil(row) * ROW_WIDTH + Math.ceil(x)) * 3 + 1;
}

interface TileEntry {
  container: Container;
  top?: Container;
  items: { clientId: number; count?: number }[];
  animated: AnimatedSprite[];
  seen: number;
}

/** Retains the sprites for the visible, unoccluded tiles of one floor. */
export class TileFloor {
  readonly container = new Container();
  private readonly entries = new Map<number, TileEntry>();
  private revision = 0;

  private readonly datIndex: Map<number, ThingType>;
  private readonly getTexture: (id: number) => Texture | null;
  private readonly animated?: Set<AnimatedSprite>;

  constructor(
    datIndex: Map<number, ThingType>,
    getTexture: (id: number) => Texture | null,
    animated?: Set<AnimatedSprite>,
  ) {
    this.datIndex = datIndex;
    this.getTexture = getTexture;
    this.animated = animated;
    this.container.sortableChildren = true;
  }

  update(tiles: Iterable<ResolvedTile>, covered?: ReadonlySet<number>, frame = 0): void {
    this.revision++;
    for (const tile of tiles) {
      const key = tilePositionKey(tile.x, tile.y);
      if (covered?.has(key) || tile.items.length === 0) continue;
      const old = this.entries.get(key);
      // The live world synthesizes ResolvedTiles for each scan. Compare
      // the ordered ids and count bytes (which also encode fluid subtypes).
      if (old && old.items.length === tile.items.length &&
          tile.items.every((item, i) => item.clientId === old.items[i].clientId && item.count === old.items[i].count)) {
        old.seen = this.revision;
        continue;
      }
      if (old) this.remove(old);
      const container = new Container();
      container.zIndex = creatureDrawOrder(tile.y, tile.x) - 1;
      let top: Container | undefined;
      const animated: AnimatedSprite[] = [];
      renderTile(tile, container, animated, this.datIndex, this.getTexture, () => {
        if (!top) {
          top = new Container();
          top.zIndex = container.zIndex + 2;
          this.container.addChild(top);
        }
        return top;
      });
      this.container.addChild(container);
      if (this.animated) {
        for (const sprite of animated) {
          setItemAnimationFrame(sprite, frame);
          this.animated.add(sprite);
        }
      }
      this.entries.set(key, {
        container, top, animated, seen: this.revision, items: tile.items.map(({ clientId, count }) => ({ clientId, count })),
      });
    }
    for (const [key, entry] of this.entries) {
      if (entry.seen !== this.revision) {
        this.remove(entry);
        this.entries.delete(key);
      }
    }
  }

  /** Whether this floor currently draws the tile at world (x, y). */
  has(x: number, y: number): boolean {
    return this.entries.has(tilePositionKey(x, y));
  }

  private remove(entry: TileEntry): void {
    for (const sprite of entry.animated) this.animated?.delete(sprite);
    entry.container.destroy({ children: true });
    entry.top?.destroy({ children: true });
  }

  destroy(): void {
    for (const entry of this.entries.values()) this.remove(entry);
    this.entries.clear();
    // Creature sprites and persistent nameplates belong to the caller.
    this.container.destroy();
  }
}
