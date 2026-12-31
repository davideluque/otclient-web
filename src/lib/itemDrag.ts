import { ensureDragStyles } from './jamera/tapFeedback';
import type { WirePosition } from './net/common/types';
import { onMac } from './ui/mouseRules';
import { containerSlotPosition, inventorySlotPosition } from './net/common/virtualPosition';

/** As far as any press may shake (ui/holdPress.ts, jamera/interactions.ts): what is a drag is no press any more. */
const MOVE_PX = 12;

/** Marks a place in a bag, or on the player, as somewhere to drag from and to. */
export const markBagCell = (cell: HTMLElement, window: number, slot: number): void => { cell.dataset.place = window + ':' + slot; };
export const markWornCell = (cell: HTMLElement, slot: number): void => { cell.dataset.place = String(slot); };

/** The marked cell under the mouse, and the place it stands for. */
export function cellUnder({ target }: Pick<MouseEvent, 'target'>): { cell: HTMLElement; place: WirePosition } | null {
  const cell = target instanceof Element ? target.closest<HTMLElement>('[data-place]') : null;
  if (!cell) return null;
  const [first, slot] = cell.dataset.place!.split(':').map(Number);
  return { cell, place: slot === undefined ? inventorySlotPosition(first) : containerSlotPosition(first, slot) };
}

export interface DragHost<T> {
  /** What the left button or the finger went down on; null when it cannot be dragged. */
  grab(event: MouseEvent, byFinger: boolean): T | null;
  crosshair?(thing: T): boolean;
  picture(thing: T): HTMLElement | null;
  /** The mouse goes over this now, null at the end. */
  over(event: MouseEvent | null, thing?: T): void;
  /** `event`: where it was let go, and with which keys. */
  drop(thing: T, event: MouseEvent): void;
}

/**
 * Drags with the left button of a mouse, however long it is held first. Escape or another button calls it off. Until every button is up, nothing of it
 * is a click or a menu, wherever the mouse is by then. A finger drags where the browser leaves the movement to the page (touch-action),
 * and only the finger it began with: the other thumb walks and fights meanwhile.
 */
export function bindItemDrag<T>(host: DragHost<T>): () => void {
  let from: { thing: T; x: number; y: number; pointer: number; buttons: number; finger: boolean } | null = null, ghost: HTMLElement | null = null, busy = false;
  const { classList: page } = document.documentElement;
  const end = (): void => {
    const dragging = from && busy;
    from = null;
    if (!dragging) return;
    ghost?.remove();
    ghost = null;
    page.remove('item-dragging', 'push-dragging');
    host.over(null);
  };
  const down = (event: PointerEvent): void => {
    const finger = event.pointerType !== 'mouse';
    // A new first finger: whatever became of the last one, it is gone.
    if (finger && from?.finger && event.pointerId !== from.pointer && !event.isPrimary) return;
    end();
    busy = false;
    // On a Mac, the left button with Ctrl can call itself the right one.
    const thing = finger || event.button === 0 || event.button === 2 && event.ctrlKey && onMac() ? host.grab(event, finger) : null;
    if (thing) from = { thing, x: event.clientX, y: event.clientY, pointer: event.pointerId, buttons: event.buttons, finger };
  };
  const move = (event: PointerEvent): void => {
    if (!from || event.pointerId !== from.pointer) return;
    if (!from.finger && event.buttons !== from.buttons) { // A second button, or let go outside the page.
      end();
      busy &&= event.buttons > 0;
      return;
    }
    if (!busy) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) <= MOVE_PX) return;
      if (from.finger && document.querySelector('.action-sheet')) { from = null; return; } // It was held: the menu has it.
      ensureDragStyles();
      busy = true;
      if (host.crosshair?.(from.thing)) page.add('push-dragging');
      else {
        page.add('item-dragging');
        ghost = document.createElement('div');
        ghost.className = from.finger ? 'world-item-drag by-finger' : 'world-item-drag';
        const picture = host.picture(from.thing);
        if (picture) ghost.appendChild(picture);
        document.body.appendChild(ghost);
      }
      // Otherwise every movement would still be told to the cell it began on.
      if (from.finger && event.target instanceof Element && event.target.hasPointerCapture?.(event.pointerId)) event.target.releasePointerCapture(event.pointerId);
    }
    event.preventDefault();
    if (ghost) {
      ghost.style.left = event.clientX + 'px';
      ghost.style.top = event.clientY + 'px';
    }
    host.over(event, from.thing);
  };
  const up = (event: PointerEvent): void => {
    if (from?.finger ? event.pointerId !== from.pointer : event.pointerType !== 'mouse') return;
    setTimeout(() => { if (!from) busy = false; }); // After the click, which comes right behind.
    const dropped = busy && from;
    end();
    if (dropped) host.drop(dropped.thing, event);
  };
  const cancel = (event: PointerEvent): void => { if (!from || event.pointerId === from.pointer) end(); };
  const key = (event: KeyboardEvent): void => {
    if (!from || !busy || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation(); // Nothing else closes with it.
    end();
  };
  const swallow = (event: MouseEvent): void => {
    if (event.type === 'click' && !event.detail) return; // From a key or a controller, not from this mouse.
    if (!busy) { // On a Mac, Ctrl and the left button ask for a menu too, and can still become a drag.
      if (event.type === 'contextmenu') { if (event.ctrlKey && from) event.preventDefault(); else end(); }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const blur = (event: Event): void => { if (!(event.target instanceof Element)) end(); }; // Not when only a button loses the focus.
  const heard = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', cancel], ['blur', blur],
    ['keydown', key], ['click', swallow], ['dblclick', swallow], ['contextmenu', swallow]] as [string, EventListener][];
  for (const [type, listener] of heard) window.addEventListener(type, listener, true);
  return () => {
    end();
    for (const [type, listener] of heard) window.removeEventListener(type, listener, true);
  };
}
