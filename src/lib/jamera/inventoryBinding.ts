import { carriedItemMenu, lookAtCarried, openCarried, useCarried, type CarriedItemOptions, type CarriedPlace } from './carriedItemMenu';
import { createInventoryPane, slotName, type InventoryPaneHandle, type InventoryPaneOptions } from '../inventoryPane';
import type { MapTileItem } from '../net/common/types';
import type { GameClient } from '../net/common/GameClient';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { ItemMoves } from './itemMoves';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';

/**
 * Feeds the inventory pane from live equipment packets, replacing #146's
 * discard consumers: 0x78 InventorySet (U8 slot + item) and 0x79
 * InventoryClear (U8 slot). Tapping a filled slot opens its action sheet
 * or directly toggles the equipped backpack. The pane starts hidden behind a game-menu entry, like the
 * skill pane. Registered after registerWireSkips so these handlers
 * override per opcode.
 */
export interface InventoryBindingHandle {
  readonly items: ReadonlyMap<number, Readonly<MapTileItem>>;
  subscribeItems(listener: () => void): () => void;
  show(): void;
  /** On screen, and not hidden while a controller plays. */
  readonly visible: boolean;
  /** Toggle pane visibility (wired to a game-menu entry). */
  toggle(): void;
  destroy(): void;
}

export interface InventoryBindingOptions extends InventoryPaneOptions, CarriedItemOptions {
  /**
   * A window number for a container about to be opened; `wornBackpack` when it is the worn backpack itself (#800).
   * Null when there is nothing to ask the server for.
   */
  nextContainerId?: (wornBackpack: boolean, itemId: number) => number | null;
  /** Moves a worn thing when its turn comes. */
  move?: ItemMoves['move'];
  /** The open bags a worn thing can go to. */
  bags?: CarriedPlace['bags'];
}

export function bindInventory(
  client: GameClient,
  parent: HTMLElement = document.body,
  opts: InventoryBindingOptions = {},
): InventoryBindingHandle {
  const { nextContainerId = () => 0 } = opts;
  const protocol = client.getProtocol();
  const op = protocol.serverOpcodes;
  const dispatcher = client.getDispatcher();

  let pane: InventoryPaneHandle | null = null;
  let sheet: ActionSheetHandle | null = null;
  const items = new Map<number, MapTileItem>();
  const listeners = new Set<() => void>();
  let selectedSlot = 0;
  const updateSlot = (wireSlot: number, item: MapTileItem | null): void => {
    if (wireSlot === selectedSlot) {
      sheet?.close();
      sheet = null;
      selectedSlot = 0;
    }
    const name = slotName(wireSlot);
    if (!name) return;
    if (item) items.set(wireSlot,item);
    else items.delete(wireSlot);
    ensurePane().setSlot(name,item?.id ?? null,item?.count);
    for (const listener of listeners) listener();
  };
  const worn = (wireSlot: number, itemId: number) => ({ position: inventorySlotPosition(wireSlot), thingId: itemId, stackPos: wireSlot });
  const windowId = (wireSlot: number, itemId: number) => () => nextContainerId(wireSlot === PLAYER_BACKPACK_SLOT, itemId);
  const openMenu = (wireSlot: number, itemId: number, count: number | undefined): void => {
    selectedSlot = wireSlot;
    const item = items.get(wireSlot), { move } = opts;
    sheet = showActionSheet({ ...carriedItemMenu(client, opts, worn(wireSlot, itemId), count ?? 1, {
      ...move && item ? { move: send => { move(item, send); } } : {},
      toBackpack: 'Unequip → backpack', windowId: windowId(wireSlot, itemId), bags: opts.bags, show: next => { sheet = showActionSheet({ ...next, parent }); },
    }), parent });
  };
  let open = false;
  const ensurePane = (): InventoryPaneHandle => {
    if (!pane) {
      pane = createInventoryPane(parent, {
        ...opts,
        // The ✕ and the menu toggle flip the same flag (see statsBinding).
        onClose: () => {
          open = false;
          pane?.setVisible(false);
        },
        onSlotTap: (wireSlot, itemId, count, mouse) => {
          sheet?.close();
          const from = worn(wireSlot, itemId);
          if (wireSlot === PLAYER_BACKPACK_SLOT) {
            if (!mouse) openCarried(client, from, windowId(wireSlot, itemId));
            return;
          }
          if (!opts.offerItem?.(from) && !mouse) openMenu(wireSlot, itemId, count);
        },
        onSlotMouse: (wireSlot, itemId, count, press) => {
          sheet?.close();
          const from = worn(wireSlot, itemId);
          if (press === 'menu') openMenu(wireSlot, itemId, count);
          else if (press === 'look') lookAtCarried(client, from);
          else useCarried(client, opts, from, count ?? 1, windowId(wireSlot, itemId));
        },
      });
      pane.setVisible(open);
    }
    return pane;
  };

  dispatcher.on(op.InventorySet, (p) => {
    const { slot, item } = protocol.inventory.parseSet(p);
    updateSlot(slot, item);
  });
  dispatcher.on(op.InventoryClear, (p) => {
    updateSlot(protocol.inventory.parseClear(p).slot, null);
  });

  return {
    items,
    subscribeItems(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    show: () => {
      open = true;
      ensurePane().setVisible(open);
    },
    get visible() { return open && (pane?.el.getClientRects().length ?? 0) > 0; },
    toggle: () => {
      open = !open;
      ensurePane().setVisible(open);
    },
    destroy: () => {
      dispatcher.off(op.InventorySet);
      dispatcher.off(op.InventoryClear);
      sheet?.close();
      pane?.destroy();
      listeners.clear();
      items.clear();
    },
  };
}
