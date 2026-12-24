/**
 * Can the client already see that the server will refuse a step onto a tile (#849)?
 *
 * Only what is certain counts: a thing nobody walks through, or a creature that stands there.
 * The answer decides what is drawn, never what is asked: the walk still goes to the server,
 * which alone knows. A wrong "solid" costs a late start of one step, never a tile that cannot
 * be entered.
 */
import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';

/** A creature that took a step this recently is on its way and may free the tile. */
const ON_THE_MOVE_MS = 1500;

export interface SolidAheadView {
  world: GameWorld;
  /** Item properties by id; undefined while the game data loads. */
  dat: ReadonlyMap<number, ThingType> | undefined;
  /** Stairs, ramps and holes: marked solid in the data, yet walked onto. */
  floorChangeIds?: ReadonlySet<number>;
  now: number;
}

export function looksSolid({ world, dat, floorChangeIds, now }: SolidAheadView, to: { x: number; y: number; z: number }): boolean {
  const tile = dat && world.getTile(to.x, to.y, to.z);
  if (!tile) return false;
  if (tile.items.some(({ id }) => !floorChangeIds?.has(id) && dat.get(id)?.attrs.has(DatAttr.NotWalkable))) return true;
  return tile.creatures.some(({ id }) => {
    if (id === world.playerCreatureId) return false;
    const movedAt = world.getCreature(id)?.lastMoveAt;
    return movedAt === undefined || now - movedAt > ON_THE_MOVE_MS;
  });
}
