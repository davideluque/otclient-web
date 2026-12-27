import { TILE_SIZE } from '../../constants';
import type { ThingType } from '../dat';
import { raise } from './elevation';

interface Tiles { getTile(x: number, y: number, z: number): { items: readonly { id: number }[] } | undefined }

/** How far up and to the left, in pixels, a tile's things move whoever stands on them. */
function elevationOf(world: Tiles, datIndex: ReadonlyMap<number, ThingType>, x: number, y: number, z: number): number {
  return world.getTile(x, y, z)?.items.reduce((sum, { id }) => raise(sum, datIndex.get(id)), 0) ?? 0;
}

/**
 * Where a creature at `at` is drawn, in tiles: on top of the boxes, tables or stairs there.
 * Between two tiles it goes up or down evenly, so nobody jumps onto a box.
 */
export function standingAt(
  world: Tiles, datIndex: ReadonlyMap<number, ThingType>, at: { x: number; y: number }, z: number,
): { x: number; y: number } {
  const west = Math.floor(at.x), east = Math.ceil(at.x), north = Math.floor(at.y), south = Math.ceil(at.y);
  const u = at.x - west, v = at.y - north;
  // Diagonally, a step goes along one of the tile's two diagonals; the place tells which one.
  const rising = west !== east && north !== south && Math.abs(u + v - 1) < Math.abs(u - v);
  const from = elevationOf(world, datIndex, west, rising ? south : north, z);
  const to = west === east && north === south ? from : elevationOf(world, datIndex, east, rising ? north : south, z);
  const lift = (from + (to - from) * (west === east ? v : u)) / TILE_SIZE;
  return { x: at.x - lift, y: at.y - lift };
}
