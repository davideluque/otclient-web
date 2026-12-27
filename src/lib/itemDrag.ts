import type { MapTileItem, WirePosition } from './net/common/types';
import { containerSlotPosition, inventorySlotPosition } from './net/common/virtualPosition';
import type { CarriedThing } from './jamera/carriedThings';

const PANES = '.container-pane,.inventory-pane';
const MOVE_PX = 5;

/** Marks a cell of a bag, or a place on the body, as somewhere to drag from and to. */
export const markBagCell = (cell: HTMLElement, window: number, slot: number): void => { cell.dataset.place = window + ':' + slot; };
export const markWornCell = (cell: HTMLElement, slot: number): void => { cell.dataset.place = String(slot); };

function placeOf(cell: HTMLElement): WirePosition {
  const [first, slot] = cell.dataset.place!.split(':').map(Number);
  return slot === undefined ? inventorySlotPosition(first) : containerSlotPosition(first, slot);
}
const cellAt = (x: number, y: number): HTMLElement | null => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-place]') ?? null;
export const same = (a: WirePosition, b: WirePosition): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

/** The place on a window under the pointer; null between the places, undefined beside the windows. */
export function dropPlace(x: number, y: number): WirePosition | null | undefined {
  const cell = cellAt(x, y);
  if (cell) return placeOf(cell);
  return document.elementFromPoint(x, y)?.closest(PANES) ? null : undefined;
}

/** The click that follows the end of a drag is part of it, wherever it goes. */
export function swallowClick(): void {
  const swallow = (click: MouseEvent): void => { click.preventDefault(); click.stopImmediatePropagation(); };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, true));
}

export interface DragHost {
  carried(): readonly CarriedThing[];
  /** The tile in the game under the pointer, or null beside the game. */
  tileAt(event: MouseEvent): WirePosition | null;
  /** `event` says which keys were held. */
  move(thing: CarriedThing, to: WirePosition, event: MouseEvent): void;
  /** It was let go where nothing can lie. */
  refused(): void;
  /** It is not there any more. */
  gone(): void;
}

/**
 * Drags things with the mouse from a bag or the body to another place, a bag that lies there or the ground (#976), for a pile
 * the game asks how many. A finger does not drag here: it scrolls, and has the menu of the item.
 */
export function bindItemDrag(host: DragHost): () => void {
  let from: { item: Readonly<MapTileItem>; cell: HTMLElement; x: number; y: number; pointer: number } | null = null;
  let ghost: HTMLElement | null = null, over: HTMLElement | null = null;
  const show = (cell: HTMLElement | null): void => {
    if (cell === over) return;
    if (over) over.style.outline = '';
    over = cell;
    if (over) over.style.outline = '2px solid var(--gp-gold)';
  };
  const end = (): void => {
    from = null;
    ghost?.remove();
    ghost = null;
    show(null);
  };
  const down = (event: PointerEvent): void => {
    end();
    if (event.pointerType !== 'mouse' || event.button !== 0 || !(event.target instanceof Element)) return;
    const cell = event.target.closest<HTMLElement>('[data-place]');
    const place = cell && placeOf(cell), thing = place && host.carried().find(one => same(one.from.position, place));
    if (thing) from = { item: thing.item, cell: cell!, x: event.clientX, y: event.clientY, pointer: event.pointerId };
  };
  const move = (event: PointerEvent): void => {
    if (!from || event.pointerId !== from.pointer) return;
    if (!(event.buttons & 1)) { end(); return; } // Let go outside the page.
    if (!ghost) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < MOVE_PX) return;
      ghost = document.body.appendChild(document.createElement('div'));
      ghost.className = 'item-drag';
      ghost.style.cssText = 'position:fixed;z-index:80;width:40px;height:40px;margin:-20px 0 0 -20px;pointer-events:none;opacity:.85';
      const picture = from.cell.querySelector('canvas');
      if (picture) {
        const copy = ghost.appendChild(document.createElement('canvas'));
        copy.width = picture.width;
        copy.height = picture.height;
        copy.style.cssText = 'width:100%;height:100%;object-fit:contain;image-rendering:pixelated';
        copy.getContext('2d')?.drawImage(picture, 0, 0);
      }
    }
    event.preventDefault();
    ghost.style.left = event.clientX + 'px';
    ghost.style.top = event.clientY + 'px';
    show(cellAt(event.clientX, event.clientY));
  };
  const up = (event: PointerEvent): void => {
    if (!from || event.pointerId !== from.pointer) return;
    const { item } = from, dragged = !!ghost, place = dropPlace(event.clientX, event.clientY);
    end();
    if (!dragged) return;
    swallowClick();
    // The bag can have changed meanwhile: the item is where it is now, or gone.
    const thing = host.carried().find(one => one.item === item), to = place === undefined ? host.tileAt(event) : place;
    if (!thing) host.gone();
    else if (!to) host.refused();
    else if (!same(thing.from.position, to)) host.move(thing, to, event);
  };
  window.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', end);
  return () => {
    end();
    window.removeEventListener('pointerdown', down);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', end);
  };
}
