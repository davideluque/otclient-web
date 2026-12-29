import { TILE_SIZE } from '../../constants';
import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';
import type { MapTile } from '../net/common/types';
import { raise, readPixelDisplacement } from './elevation';

/**
 * Walk from the camera down. Each open cell is a screen position, so
 * its world coordinates decrease by one on both axes at each depth.
 * Only FullGround closes it. Plain ground and borders can have holes.
 *
 * The dirty floors run from the deepest to the shallowest one that
 * changed. Clean floors still contribute cover, but need no tile lists.
 */
export function visibleTilesBelow(
  world: GameWorld, datIndex: Map<number, ThingType>,
  x1: number, y1: number, x2: number, y2: number,
  dirty: readonly number[], cameraZ: number,
): Map<number, MapTile[]> {
  const result = new Map<number, MapTile[]>();
  if (!dirty.length) return result;
  const deepest = dirty[0], firstDirty = dirty[dirty.length - 1];
  const width = x2 - x1 + 1, height = y2 - y1 + 1;
  const covered = new Uint8Array(width * height);
  const columns = Array.from({ length: width }, (_, x) => x);
  const open = Array.from({ length: height }, () => columns.slice());
  let closed = 0;

  for (let z = cameraZ; z <= deepest; z++) {
    const dz = z - cameraZ;
    const left = x1 - dz, top = y1 - dz;
    const paint = z >= firstDirty;
    let tiles: MapTile[] | undefined;

    // Check exceptions before closing this floor's cells. Even after
    // the last hole closes a picture can reach past the top or left edge.
    if (paint && closed && world.overhangs.size) {
      for (const tile of world.overhangs.region(left, top, x2 - dz, y2 - dz, z)) {
        const x = tile.x - left, y = tile.y - top;
        if (covered[y * width + x] && reachesOpening(world.paintOrder(tile.items), datIndex, covered, width, x, y)) {
          if (!tiles) tiles = [];
          tiles.push(tile);
        }
      }
    }
    const overhangs = tiles?.length ?? 0;

    // Skip empty sky a row at a time. Compact each row in place so
    // closed cells never need another ground lookup.
    for (let y = 0; y < height && closed < covered.length; y++) {
      const xs = open[y];
      if (!xs.length) continue;
      const row = world.tileRow(top + y, z);
      if (!row) continue;
      let remaining = 0;
      for (const x of xs) {
        const tile = row.get(left + x);
        if (tile && tile.items.length) {
          if (paint) {
            if (!tiles) tiles = [];
            tiles.push(tile);
          }
          if (z < deepest && hasFullGround(tile, datIndex)) {
            covered[y * width + x] = 1;
            closed++;
            continue;
          }
        }
        xs[remaining++] = x;
      }
      xs.length = remaining;
    }
    if (tiles) {
      // Both passes are row-major. Keep that order for texture requests too.
      if (overhangs && tiles.length > overhangs) tiles.sort((a, b) => a.y - b.y || a.x - b.x);
      result.set(z, tiles);
    }
    if (closed === covered.length && !world.overhangs.size) break;
  }
  return result;
}

function hasFullGround(tile: MapTile, datIndex: Map<number, ThingType>): boolean {
  for (const item of tile.items) {
    if (datIndex.get(item.id)?.attrs.has(DatAttr.FullGround)) return true;
  }
  return false;
}

/** Mirror renderTile, including the pile under each item and its own pixel offset. */
function reachesOpening(
  items: MapTile['items'], datIndex: Map<number, ThingType>,
  covered: Uint8Array, width: number, x: number, y: number,
): boolean {
  let elevation = 0;
  for (const item of items) {
    const type = datIndex.get(item.id);
    if (!type) continue;
    const shift = readPixelDisplacement(type);
    const raised = type.attrs.has(DatAttr.OnTop) ? 0 : elevation;
    const left = x - (type.frameGroup.width - 1) - Math.ceil((shift.x + raised) / TILE_SIZE);
    const top = y - (type.frameGroup.height - 1) - Math.ceil((shift.y + raised) / TILE_SIZE);
    // Outside the scanned region there is no proof of cover.
    if (left < 0 || top < 0) return true;
    for (let row = top; row <= y; row++) {
      for (let col = left; col <= x; col++) {
        if (!covered[row * width + col]) return true;
      }
    }
    elevation = raise(elevation, type);
  }
  return false;
}
