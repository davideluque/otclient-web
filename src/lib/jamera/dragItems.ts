import { bindItemDrag, cellUnder } from '../itemDrag';
import { itemAmount } from '../items/itemAmount';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { containerSlotOf } from '../net/common/virtualPosition';
import type { ContainerBindingHandle } from './containerBinding';
import type { FloorItem, InteractionsHandle } from './interactions';
import type { Push } from './push';
import { askHowMany, closeHowMany } from './moveStack';

export interface DragItemsOptions {
  bags: Pick<ContainerBindingHandle, 'manager' | 'move' | 'find' | 'hold'>;
  worn(): ReadonlyMap<number, Readonly<MapTileItem>>;
  /** Null until the pictures are there. */
  floor(): Pick<InteractionsHandle, 'isArmed' | 'floorItemUnder' | 'tileUnder' | 'placeOnFloor' | 'markTile' | 'pushes' | 'canThrowTo'> | null;
  /** Whether what is dropped on a thing of this kind goes into it. */
  isBag(itemId: number): boolean;
  picture?: (itemId: number, count?: number) => HTMLElement | null;
  /** It was let go where nothing can lie. */
  onRefused(): void;
  /** It has changed or is gone. */
  onLost(): void;
}

/**
 * Drags things with the mouse, or with a finger out of the small windows of a phone, between bags, bodies, the depot, the player and the floor (#976), as in Tibia. Dropped on a bag,
 * a thing goes into it: the server does that by itself. Every move waits its turn (itemMoves.ts), and only then both the thing
 * and the place are looked up. Whatever is not the same any more by then stays where it is.
 */
export interface DragItemsHandle {
  /** A finger let something from the floor go here (interactions.ts). False when that is no place in a bag. */
  fromFloor(item: FloorItem, event: MouseEvent): boolean;
  destroy(): void;
}

export function bindDragItems(client: GameClient, { bags, worn, floor, isBag, picture, onRefused, onLost }: DragItemsOptions): DragItemsHandle {
  const itemAt = (place: WirePosition): Readonly<MapTileItem> | undefined => {
    const slot = containerSlotOf(place);
    return slot ? bags.manager.get(slot.id)?.items[slot.slot] : worn().get(place.y);
  };
  let marked: HTMLElement | null = null;
  interface Dragged { item: Readonly<MapTileItem>; onFloor: FloorItem | null }
  const drop = ({ item, onFloor }: Dragged, event: MouseEvent, cell = cellUnder(event)): void => {
    const tile = cell ? null : floor()?.tileUnder(event, !!onFloor) ?? null;
    const lies = onFloor && floor()?.placeOnFloor(onFloor);
    if (!(onFloor ? lies?.now() : bags.find(item))) { onLost(); return; }
    if (!cell && !tile) { onRefused(); return; }
    if (cell ? itemAt(cell.place) === item : onFloor?.position.x === tile!.x && onFloor.position.y === tile!.y) return; // Put back.
    if (onFloor && tile && !floor()?.canThrowTo(tile)) return;
    const place = cell ? bags.hold(cell.place) : () => tile, there = cell && itemAt(cell.place), window = cell && containerSlotOf(cell.place);
    const into = cell && !(window && bags.manager.get(window.id)?.field) ? { window: window?.id ?? null, slot: window ? null : cell.place.y, isBag: !!there && isBag(there.id) } : undefined;
    askHowMany(itemAmount(item), event, count => bags.move(item, from => {
      const to = place();
      return to !== null && client.send(client.getProtocol().actions.buildMoveThing(from.position, from.thingId, from.stackPos, to, count)) !== false;
    }, lies ?? undefined, into));
  };
  const stop = bindItemDrag<Dragged | Push>({
    grab: (event, byFinger) => {
      if (floor()?.isArmed) return null; // This press says what the target is.
      if (byFinger && !(event.target instanceof Element && event.target.closest('.container-pane.small'))) return null;
      const cell = cellUnder(event), onFloor = cell ? null : floor()?.floorItemUnder(event) ?? null;
      if (onFloor && 'creatureId' in onFloor) return onFloor;
      const item = cell ? itemAt(cell.place) : onFloor?.item;
      return item ? { item, onFloor } : null;
    },
    crosshair: thing => 'creatureId' in thing,
    picture: thing => 'item' in thing ? picture?.(thing.item.id, thing.item.count) ?? null : null,
    over: (event, thing) => {
      marked?.classList.remove('item-drop-cell');
      marked = event && thing && 'item' in thing && cellUnder(event)?.cell || null;
      marked?.classList.add('item-drop-cell');
      floor()?.markTile(event);
    },
    drop(thing, event) {
      if ('item' in thing) { drop(thing, event); return; }
      const map = floor(), to = map?.tileUnder(event, true);
      if (map && to && !map.pushes.push(thing, to)) onLost();
    },
  });
  return {
    fromFloor(onFloor, event) {
      const cell = cellUnder({ target: document.elementFromPoint(event.clientX, event.clientY) });
      if (cell) drop({ item: onFloor.item, onFloor }, event, cell);
      return !!cell;
    },
    destroy() {
      stop();
      closeHowMany();
    },
  };
}
