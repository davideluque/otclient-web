/**
 * Can the client already see that the server will refuse a step onto a tile (#849)?
 *
 * Only what is certain counts: a thing nobody walks through, no ground at all, or a creature that stands there.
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
  if (!dat) return false;
  const tile = world.getTile(to.x, to.y, to.z);
  // The server has shown all places in view: one without a tile is empty.
  if (!tile) return world.canSee(to);
  if (tile.items.some(({ id }) => !floorChangeIds?.has(id) && dat.get(id)?.attrs.has(DatAttr.NotWalkable))) return true;
  // Every server refuses a tile without ground. A hole leads on, and a thing without data may be one.
  if (!tile.items.some(({ id }) => floorChangeIds?.has(id) || (dat.get(id)?.attrs.has(DatAttr.Ground) ?? true))) return true;
  return tile.creatures.some(({ id }) => {
    if (id === world.playerCreatureId) return false;
    const movedAt = world.getCreature(id)?.lastMoveAt;
    return movedAt === undefined || now - movedAt > ON_THE_MOVE_MS;
  });
}

/**
 * A tile to stop before in time: a creature on it or next to it, or something no way leads over, as a burning field.
 * Also one that leads to another floor: the server takes longer there, and what comes after it is not known.
 */
export function needsCare({ world, dat, floorChangeIds }: SolidAheadView, to: { x: number; y: number; z: number }): boolean {
  if (!dat || world.getTile(to.x, to.y, to.z)?.items.some(({ id }) => floorChangeIds?.has(id) || dat.get(id)?.attrs.has(DatAttr.NotPathable))) return true;
  return world.getAllCreatures().some(c => c.id !== world.playerCreatureId && c.z === to.z && Math.max(Math.abs(c.x - to.x), Math.abs(c.y - to.y)) <= 1);
}

export interface SolidAhead {
  /** Is this a tile to stop before in time? */
  careful(to: { x: number; y: number; z: number }): boolean;
  solid(to: { x: number; y: number; z: number }): boolean;
  /** The server refused a step onto this tile. */
  refused(to: { x: number; y: number; z: number }): void;
}

/**
 * `looksSolid`, and the last tile that the server refused although it looks free: a door for others, the edge of
 * a protection zone, a creature that has just come. Held on, the steps after the first are not drawn either (#949).
 * It is forgotten as soon as something changes there, and with every step of the character: a tile that it has
 * crossed looks the same afterwards.
 */
export function createSolidAhead(view: () => SolidAheadView): SolidAhead {
  let last: { key: string; content: string; steps: number } | null = null;
  const keyOf = ({ x, y, z }: { x: number; y: number; z: number }): string => `${x},${y},${z}`;
  const contentOf = (world: GameWorld, { x, y, z }: { x: number; y: number; z: number }): string => {
    const tile = world.getTile(x, y, z);
    return tile ? [...tile.items.map(({ id }) => id), '|', ...tile.creatures.map(({ id }) => id)].join() : '';
  };
  return {
    careful: to => needsCare(view(), to),
    solid: to => {
      const now = view();
      if (last?.key === keyOf(to)) {
        if (last.steps === now.world.selfSteps && last.content === contentOf(now.world, to)) return true;
        last = null;
      }
      return looksSolid(now, to);
    },
    refused: to => {
      const { world } = view();
      last = { key: keyOf(to), content: contentOf(world, to), steps: world.selfSteps };
    },
  };
}
