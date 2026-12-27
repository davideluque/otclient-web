import { bindItemDrag, cellUnder } from '../itemDrag';
import { itemAmount } from '../items/itemAmount';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { containerSlotOf } from '../net/common/virtualPosition';
import type { ContainerBindingHandle } from './containerBinding';
import type { FloorItem, InteractionsHandle } from './interactions';
import { askHowMany, closeHowMany } from './moveStack';

export interface DragItemsOptions {
  bags: Pick<ContainerBindingHandle, 'manager' | 'move' | 'find' | 'hold'>;
  worn(): ReadonlyMap<number, Readonly<MapTileItem>>;
  /** Null until the pictures are there. */
  floor(): Pick<InteractionsHandle, 'isArmed' | 'floorItemUnder' | 'tileUnder' | 'placeOnFloor' | 'markTile'> | null;
  picture?: (itemId: number, count?: number) => HTMLElement | null;
  /** It was let go where nothing can lie. */
  onRefused(): void;
  /** It has changed or is gone. */
  onLost(): void;
}

/**
 * Drags things with the mouse between bags, bodies, the depot, the player and the floor (#976), as in Tibia. Dropped on a bag,
 * a thing goes into it: the server does that by itself. Every move waits its turn (itemMoves.ts), and only then both the thing
 * and the place are looked up. Whatever is not the same any more by then stays where it is.
 */
export function bindDragItems(client: GameClient, { bags, worn, floor, picture, onRefused, onLost }: DragItemsOptions): () => void {
  const itemAt = (place: WirePosition): Readonly<MapTileItem> | undefined => {
    const slot = containerSlotOf(place);
    return slot ? bags.manager.get(slot.id)?.items[slot.slot] : worn().get(place.y);
  };
  let marked: HTMLElement | null = null;
  const stop = bindItemDrag<{ item: Readonly<MapTileItem>; onFloor: FloorItem | null }>({
    grab: event => {
      if (floor()?.isArmed) return null; // This press says what the target is.
      const cell = cellUnder(event), onFloor = cell ? null : floor()?.floorItemUnder(event) ?? null;
      const item = cell ? itemAt(cell.place) : onFloor?.item;
      return item ? { item, onFloor } : null;
    },
    picture: ({ item }) => picture?.(item.id, item.count) ?? null,
    over: event => {
      marked?.classList.remove('item-drop-cell');
      marked = event && cellUnder(event)?.cell || null;
      marked?.classList.add('item-drop-cell');
      floor()?.markTile(event);
    },
    drop: ({ item, onFloor }, event) => {
      const cell = cellUnder(event), tile = cell ? null : floor()?.tileUnder(event) ?? null;
      const lies = onFloor && floor()?.placeOnFloor(onFloor);
      if (!(onFloor ? lies?.now() : bags.find(item))) { onLost(); return; }
      if (!cell && !tile) { onRefused(); return; }
      if (cell ? itemAt(cell.place) === item : onFloor?.position.x === tile!.x && onFloor.position.y === tile!.y) return; // Put back.
      const place = cell ? bags.hold(cell.place) : () => tile;
      askHowMany(itemAmount(item), event, count => bags.move(item, from => {
        const to = place();
        return to !== null && client.send(client.getProtocol().actions.buildMoveThing(from.position, from.thingId, from.stackPos, to, count)) !== false;
      }, lies ?? undefined));
    },
  });
  return () => {
    stop();
    closeHowMany();
  };
}
