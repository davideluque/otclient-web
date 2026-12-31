/**
 * Inventory pane — the classic Tibia equipment cross: ten slots in the
 * canonical 7.6 wire order (creature.h: 1 head, 2 necklace, 3 backpack,
 * 4 armor, 5 right hand, 6 left hand, 7 legs, 8 feet, 9 ring, 10 ammo).
 * Self-contained component (joystick.ts pattern): factory, injected
 * styles, explicit handle.
 *
 * Item visuals are textual for now (item id + count badge) — sprite
 * thumbnails need the atlas and arrive with a later renderer pass; the
 * slot semantics and wire plumbing don't have to wait for them.
 */
import { amountText } from './items/itemAmount';
import { makeDraggable } from './draggable';
import { markWornCell } from './itemDrag';
import { dockedOr, paneSlot } from './openPanes';
import { onPress, type Press } from './ui/holdPress';
import { onMousePress } from './ui/mousePress';
import type { MousePress } from './ui/mouseRules';

export const INVENTORY_SLOTS = [
  'head', 'necklace', 'backpack', 'armor', 'right',
  'left', 'legs', 'feet', 'ring', 'ammo',
] as const;

export type InventorySlotName = (typeof INVENTORY_SLOTS)[number];

/** The word in an empty place. The long names do not fit in it. */
const slotWord = (slot: InventorySlotName): string => ({ necklace: 'neck', backpack: 'bag' } as Partial<Record<InventorySlotName, string>>)[slot] ?? slot;

/** Wire slot byte (1-based, creature.h) → slot name. */
export function slotName(wireSlot: number): InventorySlotName | null {
  return INVENTORY_SLOTS[wireSlot - 1] ?? null;
}

export interface InventoryPaneHandle {
  readonly el: HTMLElement;
  setSlot(slot: InventorySlotName, itemId: number | null, count?: number): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

const STYLE_ID = 'inventory-pane-style';

/** The equipment cross, row by row; 0 is a gap. */
export const WORN_GRID = [2, 1, 3, 6, 4, 5, 9, 7, 10, 0, 8, 0];

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .inventory-pane {
      position: fixed; top: 50%; right: calc(12*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px))); transform: translateY(-50%);
      display: grid; grid-template-columns: repeat(3, calc(46*var(--px)));
      grid-template-rows: calc(28*var(--px)) repeat(4, calc(46*var(--px))); gap: calc(4*var(--px));
      padding: calc(10*var(--px)); background: var(--gp-surface);
      border: 1px solid var(--gp-frame); border-radius: calc(4*var(--px));
      font-family: var(--gp-font); font-weight: 700; z-index: 30; user-select: none;
    }
    .inventory-pane .drag-handle {
      grid-column: 1 / 4; grid-row: 1; color: var(--gp-gold);
      font-size: 0.9rem; line-height: calc(18*var(--px));
      display: flex; justify-content: space-between; align-items: center;
    }
    .inventory-pane .drag-handle button {
      background: none; border: none; color: var(--gp-text); font-size: 0.85rem;
      width: calc(28*var(--px)); height: calc(28*var(--px)); padding: 0; cursor: pointer; line-height: 1;
    }
    .inventory-pane .drag-handle .spacer { width: calc(28*var(--px)); }
    .inventory-pane .slot {
      background: var(--gp-sunken); border: 1px solid var(--gp-divider);
      border-radius: 3px; position: relative;
      display: flex; align-items: center; justify-content: center;
      color: var(--gp-soft); font-size: max(var(--readable), .7rem); text-align: center;
    }
    .inventory-pane .slot.filled { border-color: var(--gp-frame); color: var(--gp-text); cursor: pointer; }
    .inventory-pane .slot .count {
      position: absolute; right: 2px; bottom: 1px;
      font-size: max(var(--readable), .6rem); color: #fff; text-shadow: 0 1px 1px #000;
    }
  `;
  document.head.appendChild(style);
}

export interface InventoryPaneOptions {
  /**
   * Render an item graphic for a slot (a canvas the cell scales to
   * fit). Return null to fall back to the textual #id label — also the
   * behavior when the option is absent (gallery, pre-asset mounts).
   */
  renderThumb?: (itemId: number, count?: number) => HTMLCanvasElement | null;
  /**
   * Tap on a filled slot. `wireSlot` is the 1-based creature.h value
   * (1 head … 10 ammo); `count` is present when the slot holds a stack; `press` is null for a key.
   */
  onSlotTap?: (wireSlot: number, itemId: number, count: number | undefined, press: Press | null) => void;
  /** A press that stays, with a finger or a pointer that has only one button. */
  onSlotHold?: (wireSlot: number, itemId: number, count: number | undefined, press: Press) => void;
  /** The other presses of a mouse; without it there is only the left button. */
  onSlotMouse?: (wireSlot: number, itemId: number, count: number | undefined, press: MousePress, event: MouseEvent) => void;
  /** Called when the header \u2715 is tapped — the owner flips its open state. */
  onClose?: () => void;
}

export function createInventoryPane(
  parent: HTMLElement = document.body,
  opts: InventoryPaneOptions = {},
): InventoryPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'inventory-pane';
  const dragHandle = document.createElement('div');
  dragHandle.className = 'drag-handle';
  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  const title = document.createElement('span');
  title.textContent = 'Inventory';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '\u2715';
  closeBtn.setAttribute('aria-label', 'Close inventory');
  closeBtn.addEventListener('click', () => opts.onClose?.());
  const slot = paneSlot(() => opts.onClose?.(), dockedOr('inventory'));
  dragHandle.append(spacer, title, closeBtn);
  el.appendChild(dragHandle);

  interface SlotState { cell: HTMLElement; label: HTMLElement; count: HTMLElement; itemId: number | null; itemCount?: number; changes: number }
  const slots = new Map<InventorySlotName, SlotState>();
  const stopMouse: (() => void)[] = [];
  for (const name of INVENTORY_SLOTS) {
    const wireSlot = INVENTORY_SLOTS.indexOf(name) + 1;
    const index = WORN_GRID.indexOf(wireSlot);
    const cell = document.createElement('div');
    cell.className = 'slot';
    cell.style.gridColumn = String(index % 3 + 1);
    cell.style.gridRow = String(Math.floor(index / 3) + 2);
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = slotWord(name);
    const count = document.createElement('span');
    count.className = 'count';
    cell.append(label, count);
    el.appendChild(cell);
    const state: SlotState = { cell, label, count, itemId: null, changes: 0 };
    markWornCell(cell, wireSlot);
    // First: it keeps a click from the taps that has had its answer.
    if (opts.onSlotMouse) stopMouse.push(onMousePress(cell, (press, event) => {
      if (state.itemId !== null) opts.onSlotMouse?.(wireSlot, state.itemId, state.itemCount, press, event);
    }, () => state.changes).destroy);
    /** A press is meant for what lay there when it began. */
    let began = 0;
    cell.addEventListener('pointerdown', () => { began = state.changes; });
    onPress(cell, press => {
      if (state.itemId !== null && (!press || began === state.changes)) opts.onSlotTap?.(wireSlot, state.itemId, state.itemCount, press);
    }, press => {
      if (state.itemId !== null && began === state.changes) opts.onSlotHold?.(wireSlot, state.itemId, state.itemCount, press);
    }, !opts.onSlotMouse);
    slots.set(name, state);
  }
  parent.appendChild(el);
  const stopDragging = makeDraggable(el, dragHandle, 'inventory');

  return {
    el,
    setSlot: (slot, itemId, count) => {
      const s = slots.get(slot);
      if (!s) return;
      s.itemId = itemId;
      s.changes++;
      s.itemCount = count;
      s.cell.querySelector('canvas')?.remove();
      if (itemId === null) {
        s.cell.classList.remove('filled');
        s.label.textContent = slotWord(slot);
        s.count.textContent = '';
      } else {
        s.cell.classList.add('filled');
        const thumb = opts.renderThumb?.(itemId, count) ?? null;
        if (thumb) {
          thumb.style.cssText = 'position:absolute;top: 2px; right: 2px; bottom: 2px; left: 2px;width:calc(100% - 4px);height:calc(100% - 4px);object-fit:contain;image-rendering:pixelated;';
          s.cell.appendChild(thumb);
          s.label.textContent = '';
        } else {
          s.label.textContent = `#${itemId}`;
        }
        s.count.textContent = amountText({ id: itemId, count });
      }
    },
    setVisible: (visible) => {
      el.style.display = visible ? 'grid' : 'none';
      el.classList.toggle('open', visible);
      slot.set(visible);
    },
    destroy: () => {
      slot.set(false);
      for (const stop of stopMouse) stop();
      stopDragging();
      el.remove();
    },
  };
}
