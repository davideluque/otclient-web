import { isStackableItem } from '../net/common/itemFlags';
import type { MapTileItem } from '../net/common/types';

/** How many it is. Only a thing that stacks has an amount: the number of a vial, a bucket or a splash is the kind of fluid. */
export function itemAmount(item: Readonly<MapTileItem>, isStackable: (id: number) => boolean = isStackableItem): number {
  return isStackable(item.id) ? Math.max(1, item.count ?? 1) : 1;
}

/** What stands on its picture, as in Tibia: a single thing has no number. */
export function amountText(item: Readonly<MapTileItem>, isStackable?: (id: number) => boolean): string {
  const amount = itemAmount(item, isStackable);
  return amount > 1 ? String(amount) : '';
}
