import type { ContainerManager } from '../containers';
import type { MapTileItem } from '../net/common/types';
import { containerSlotPosition, inventorySlotPosition } from '../net/common/virtualPosition';
import type { ThingRef } from './interactions';

/** Something carried, and how the server is told which one is meant: by its place, which changes with the bag. */
export interface CarriedThing { from: ThingRef; item: Readonly<MapTileItem> }

/** All that is worn or lies in an open window. An item stays the same object while only its place changes. */
export function carriedThings(containers: Pick<ContainerManager, 'list' | 'kept'>, worn: ReadonlyMap<number, Readonly<MapTileItem>>): CarriedThing[] {
  const { list, kept } = containers;
  const windows = kept && !list.includes(kept) ? [...list, kept] : list;
  return [
    ...[...worn].map(([slot, item]) => ({ item, from: { position: inventorySlotPosition(slot), thingId: item.id, stackPos: slot } })),
    ...windows.flatMap(({ id, items }) => items.map((item, slot) =>
      ({ item, from: { position: containerSlotPosition(id, slot), thingId: item.id, stackPos: slot } }))),
  ];
}
