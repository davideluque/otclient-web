/**
 * Wire-format item knowledge derived from the client .dat file.
 *
 * The 7.6 server appends a count/subtype byte after an item's U16 client
 * ID when the item type is stackable, a splash, or a fluid container
 * (see the server's NetworkMessage::AddItem). The client can't parse any
 * item off the wire without knowing which IDs that applies to — and that
 * knowledge lives in the .dat attributes.
 *
 * Module-level singleton on purpose: there is exactly one dat per page,
 * and threading the lookup through every protocol parser signature would
 * be plumbing for its own sake. jamera populates it as soon as the asset
 * bundle's .dat parses (long before a human finishes typing credentials).
 */

import type { ThingType } from '../../dat';
import { DatAttr } from '../../dat';
import { ParseError } from '../../parseError';

let countedIds: Set<number> | null = null;
let stackableIds: ReadonlySet<number> = new Set();

export function setItemWireFlags(dat: { items: readonly Pick<ThingType, 'id' | 'attrs'>[] }): void {
  const ids = new Set<number>();
  for (const thing of dat.items) {
    if (
      thing.attrs.has(DatAttr.Stackable) ||
      thing.attrs.has(DatAttr.FluidContainer) ||
      thing.attrs.has(DatAttr.Splash)
    ) {
      ids.add(thing.id);
    }
  }
  countedIds = ids;
  stackableIds = new Set(dat.items.filter(thing => thing.attrs.has(DatAttr.Stackable)).map(thing => thing.id));
}

/** True when the count byte of `clientId` is an amount, not a kind of fluid. False while nothing is loaded. */
export function isStackableItem(clientId: number): boolean {
  return stackableIds.has(clientId);
}

/**
 * True when the wire form of `clientId` carries a trailing count byte.
 * Throws (as a ParseError, so the receive loop drops the frame instead
 * of crashing) when called before setItemWireFlags — guessing here would
 * silently misalign the stream on the first stackable, which is far
 * harder to debug than an explicit per-frame failure.
 */
export function itemHasCountByte(clientId: number): boolean {
  if (countedIds === null) {
    throw new ParseError(
      'item wire flags not initialized — setItemWireFlags must run (asset .dat parsed) before parsing items',
    );
  }
  return countedIds.has(clientId);
}

/** Whether setItemWireFlags has run — parsers misalign on stackables until then. */
export function itemWireFlagsReady(): boolean {
  return countedIds !== null;
}

/** Test helper: return to the unloaded state. */
export function resetItemWireFlags(): void {
  countedIds = null;
  stackableIds = new Set();
}
