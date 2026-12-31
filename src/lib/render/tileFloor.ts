import { Container, Sprite, type Texture } from 'pixi.js';
import { tilePositionKey } from '../../constants';
import type { ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';
import type { MapTile } from '../net/common/types';
import { refreshSprites, renderTile, setItemAnimationFrame, type AnimatedSprite } from '../tileRenderer';
import type { ResolvedTile } from '../tileMap';
import type { SheetPriority } from '../webAssets/sheetStore';

// Each unsigned 16-bit map coordinate has three consecutive painter slots:
// tile contents, creatures, and always-on-top items.
const ROW_WIDTH = 0x10000;
// What lies flat on the floor keeps the order of its tiles, below every slot above (#851).
const UNDER_ALL = ROW_WIDTH * ROW_WIDTH * 3;
export function creatureDrawOrder(row: number, x: number): number {
  // A gliding body overlaps the next row or column until its trailing edge clears it.
  return (Math.ceil(row) * ROW_WIDTH + Math.ceil(x)) * 3 + 1;
}

interface TileEntry {
  container: Container;
  floor?: Container;
  top?: Container;
  x: number;
  y: number;
  items: ResolvedTile['items'];
  liveItems?: MapTile['items'];
  animated: AnimatedSprite[];
  seen: number;
  roofed: boolean;
}

/** Under a roof: a floor lies above, or a gap of one tile in it. Upstairs a wall has no floor of its own, and stairs come through a hole. */
export const underRoof = (floorAbove: (x: number, y: number) => boolean) => (x: number, y: number): boolean =>
  floorAbove(x, y) || floorAbove(x - 1, y) && floorAbove(x + 1, y) || floorAbove(x, y - 1) && floorAbove(x, y + 1);

/** Retains the sprites for the visible, unoccluded tiles of one floor. */
export class TileFloor {
  readonly container = new Container();
  private readonly entries = new Map<number, TileEntry>();
  private revision = 0;

  private readonly datIndex: Map<number, ThingType>;
  private readonly getTexture: (id: number, priority?: SheetPriority) => Texture | null;
  private readonly animated?: Set<AnimatedSprite>;
  /** How soon a tile's sprites are needed, where they load on demand. */
  private readonly priorityAt?: (x: number, y: number) => SheetPriority;
  /** Whether this place is under a roof. */
  private readonly roofedAt?: (x: number, y: number) => boolean;
  private roofTint = 0xffffff;

  constructor(
    datIndex: Map<number, ThingType>,
    getTexture: (id: number, priority?: SheetPriority) => Texture | null,
    animated?: Set<AnimatedSprite>,
    priorityAt?: (x: number, y: number) => SheetPriority,
    roofedAt?: (x: number, y: number) => boolean,
  ) {
    this.datIndex = datIndex;
    this.getTexture = getTexture;
    this.animated = animated;
    this.priorityAt = priorityAt;
    this.roofedAt = roofedAt;
    this.container.sortableChildren = true;
  }

  update(tiles: Iterable<ResolvedTile>, covered?: ReadonlySet<number>, frame = 0): void {
    this.revision++;
    for (const tile of tiles) {
      const key = tilePositionKey(tile.x, tile.y);
      if (covered?.has(key) || tile.items.length === 0) continue;
      this.paint(key, tile, frame);
    }
    this.removeUnseen();
  }

  updateLive(world: GameWorld, tiles: Iterable<MapTile>, frame: number): void {
    this.revision++;
    for (const tile of tiles) {
      if (!tile.items.length) continue;
      const key = tilePositionKey(tile.x, tile.y);
      const old = this.entries.get(key);
      // GameWorld replaces the items array on every stack edit. A pan
      // can keep the entire overlap without resolving its items again.
      if (old && old.liveItems === tile.items) {
        old.seen = this.revision;
        continue;
      }
      this.paint(key, world.resolveTile(tile), frame, tile.items);
    }
    this.removeUnseen();
  }

  private paint(key: number, tile: ResolvedTile, frame: number, liveItems?: MapTile['items']): void {
    const old = this.entries.get(key);
    // A new server description can still show exactly the same items.
    if (old && old.items.length === tile.items.length &&
        tile.items.every((item, i) => item.clientId === old.items[i].clientId && item.count === old.items[i].count)) {
      old.liveItems = liveItems;
      old.seen = this.revision;
      return;
    }
    if (old) this.remove(old);
    const container = new Container();
    container.zIndex = creatureDrawOrder(tile.y, tile.x) - 1;
    let top: Container | undefined;
    let floor: Container | undefined;
    const animated: AnimatedSprite[] = [];
    const priority = this.priorityAt?.(tile.x, tile.y);
    const getTexture = priority === undefined ? this.getTexture : (id: number) => this.getTexture(id, priority);
    renderTile(tile, container, animated, this.datIndex, getTexture, () => {
      if (!top) {
        top = new Container();
        top.zIndex = container.zIndex + 2;
        this.container.addChild(top);
      }
      return top;
    }, () => {
      if (!floor) {
        floor = new Container();
        floor.zIndex = container.zIndex - UNDER_ALL;
        this.container.addChild(floor);
      }
      return floor;
    });
    if (container.children.length > 0) this.container.addChild(container);
    if (this.animated) {
      for (const sprite of animated) {
        setItemAnimationFrame(sprite, frame);
        this.animated.add(sprite);
      }
    }
    const entry = {
      container, floor, top, animated, x: tile.x, y: tile.y, seen: this.revision, liveItems, roofed: this.roofedAt?.(tile.x, tile.y) ?? false,
      items: liveItems ? tile.items : tile.items.map(({ clientId, count }) => ({ clientId, count })),
    };
    if (entry.roofed) this.shade(entry);
    this.entries.set(key, entry);
  }

  private shade({ container, floor, top }: TileEntry): void {
    for (const part of [container, floor, top]) if (part) part.tint = this.roofTint;
  }

  /** The colour everything under a roof is multiplied with. */
  shadeRoofed(tint: number): void {
    if (tint === this.roofTint) return;
    this.roofTint = tint;
    for (const entry of this.entries.values()) if (entry.roofed) this.shade(entry);
  }

  private removeUnseen(): void {
    for (const [key, entry] of this.entries) {
      if (entry.seen !== this.revision) {
        this.remove(entry);
        this.entries.delete(key);
      } else if (!entry.roofed && this.roofedAt?.(entry.x, entry.y)) {
        // The floor above came with a later part of the map.
        entry.roofed = true;
        this.shade(entry);
      }
    }
  }

  /** Every texture the drawn tiles refer to, other animation phases included. */
  visitTextures(use: (texture: Texture, x: number, y: number) => void): void {
    for (const { container, floor, top, animated, x, y } of this.entries.values()) {
      for (const parent of [container, floor, top]) {
        if (!parent) continue;
        for (const child of parent.children) if (child instanceof Sprite) use(child.texture, x, y);
      }
      for (const { texturesByPhase } of animated) for (const texture of texturesByPhase) if (texture) use(texture, x, y);
    }
  }

  /** Redraw the sprites that show one of `textures`, whose pictures changed in place. */
  refreshTextures(textures: ReadonlySet<Texture>): void {
    for (const { container, floor, top } of this.entries.values()) {
      refreshSprites(container, textures);
      if (floor) refreshSprites(floor, textures);
      if (top) refreshSprites(top, textures);
    }
  }

  /** Whether this floor currently draws the tile at world (x, y). */
  has(x: number, y: number): boolean {
    return this.entries.has(tilePositionKey(x, y));
  }

  private remove(entry: TileEntry): void {
    for (const sprite of entry.animated) this.animated?.delete(sprite);
    entry.container.destroy({ children: true });
    entry.floor?.destroy({ children: true });
    entry.top?.destroy({ children: true });
  }

  destroy(): void {
    for (const entry of this.entries.values()) this.remove(entry);
    this.entries.clear();
    // Creature sprites and persistent nameplates belong to the caller.
    this.container.destroy();
  }
}
