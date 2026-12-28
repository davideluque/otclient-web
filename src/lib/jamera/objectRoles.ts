import { resolveClientVersion } from '../clientVersion';
import { lightsOf } from '../net/createProtocol';
import { OtbFlags, OtbGroups, type OtbFile } from '../otb';

/**
 * Client-id knowledge about what the Jamera server does with a used or
 * looked-at map object. The OTB and DAT flags miss what the server only
 * knows from data/actions/actions.xml, so the two short id lists below
 * copy that file. Everything else comes from the loaded items.otb.
 */
export interface ObjectRoles {
  /** Eaten by food.lua on Use. */
  readonly food: ReadonlySet<number>;
  /** Bottom objects with an item-id action that no OTB/DAT flag reveals. */
  readonly scripted: ReadonlySet<number>;
  /** Door group items that block (closed or locked doors). */
  readonly closedDoors: ReadonlySet<number>;
  /** Doors of any state (OTB door group). */
  readonly doors: ReadonlySet<number>;
  /** OTB AllowDistRead (bit 20): Look returns "You read: ..." (signs, blackboards, graves). */
  readonly distRead: ReadonlySet<number>;
  /** OTB Readable: Use opens the text window (writable blackboards, books, letters). */
  readonly useRead: ReadonlySet<number>;
  /** Torches and lamps: Use lights them or puts them out. No flag says so. */
  readonly lights?: ReadonlySet<number>;
  /** A rope used on a tile with one of these leads up. Absent in sets made before they were collected. */
  readonly ropeSpots?: ReadonlySet<number>;
  /** What works as a rope there, the best first. */
  readonly ropes?: ReadonlySet<number>;
}

/** FOODS (data/actions/lib/actions.lua) that actions.xml routes to food.lua. */
export const FOOD_SERVER_IDS: readonly number[] = [
  2328, 2362,
  ...Array.from({length: 26}, (_, i) => 2666 + i), // 2666–2691
  2695, 2696,
  ...Array.from({length: 10}, (_, i) => 2787 + i), // 2787–2796
];

/** OnBottom items with an item-id action in actions.xml whose OTB entry is
 *  neither Useable nor a door and whose DAT entry is not ForceUse: the full
 *  blueberry bush, the ovens (baking) and the street lamps. */
export const SCRIPTED_SCENERY_SERVER_IDS: readonly number[] = [
  2785, 1479, 1480, 1786, 1787, 1788, 1789, 1790, 1791, 1792, 1793,
];

/** The ground that rope.lua takes a rope on (a dirt floor and a stone tile), and the rope itself (actions.xml). */
const ROPE_SPOT_SERVER_IDS: readonly number[] = [384, 418];
const ROPE_SERVER_IDS: readonly number[] = [2120];

/** OTB bit 20. The client's OTB table names it LookThrough (later OTB
 *  versions); the 7.6 server reads it as FLAG_ALLOWDISTREAD. */
const ALLOW_DIST_READ = OtbFlags.LookThrough;

export function objectRolesFromOtb(otb: OtbFile): ObjectRoles {
  const mapIds = (ids: readonly number[]) => {
    const out = new Set<number>();
    for (const id of ids) {
      const clientId = otb.serverToClient.get(id);
      if (clientId) out.add(clientId);
    }
    return out;
  };
  const closedDoors = new Set<number>();
  const doors = new Set<number>();
  const distRead = new Set<number>();
  const useRead = new Set<number>();
  for (const item of otb.items) {
    if (item.clientId <= 0) continue;
    if (item.group === OtbGroups.Door) {
      doors.add(item.clientId);
      if (item.flags & OtbFlags.BlockSolid) closedDoors.add(item.clientId);
    }
    if (item.flags & ALLOW_DIST_READ) distRead.add(item.clientId);
    if (item.flags & OtbFlags.Readable) useRead.add(item.clientId);
  }
  return {
    food: mapIds(FOOD_SERVER_IDS),
    scripted: mapIds(SCRIPTED_SCENERY_SERVER_IDS),
    lights: mapIds(lightsOf(resolveClientVersion().profileVersion)),
    ropeSpots: mapIds(ROPE_SPOT_SERVER_IDS),
    ropes: mapIds(ROPE_SERVER_IDS),
    closedDoors, doors, distRead, useRead,
  };
}
