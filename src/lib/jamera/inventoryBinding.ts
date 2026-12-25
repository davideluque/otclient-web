import { carriedItemUse } from './carriedItemUse';
import { debugConsole } from '../debugConsole';
import { createInventoryPane, slotName, type InventoryPaneHandle, type InventoryPaneOptions } from '../inventoryPane';
import type { MapTileItem } from '../net/common/types';
import type { GameClient } from '../net/common/GameClient';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { showActionSheet, type ActionSheetHandle, type ActionSheetAction } from '../actionSheet';
import type { ThingRef } from './interactions';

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
  /** Toggle pane visibility (wired to a game-menu entry). */
  toggle(): void;
  destroy(): void;
}

export interface InventoryBindingOptions extends InventoryPaneOptions {
  isContainer?: (itemId: number) => boolean;
  /**
   * A window number for a container about to be opened; `wornBackpack` when it is the worn backpack itself (#800).
   * Null when there is nothing to ask the server for.
   */
  nextContainerId?: (wornBackpack: boolean, itemId: number) => number | null;
  /**
   * Arms the canvas crosshair mode (InteractionsHandle.armUseWith) with
   * the tapped equipment slot as the 0x83 `from`. Absent (tests) the
   * sheet omits Use with… — same convention as containerBinding.
   */
  armUseWith?: (from: ThingRef) => void;
  /** Arms a trade offer; the next world creature tap chooses the partner. */
  armTrade?: (from: ThingRef) => void;
  /** Whether the .dat marks an item id Rotatable; absent (tests) hides Rotate. */
  isRotatable?: (itemId: number) => boolean;
}

export function bindInventory(
  client: GameClient,
  parent: HTMLElement = document.body,
  opts: InventoryBindingOptions = {},
): InventoryBindingHandle {
  const { armUseWith, armTrade, isRotatable, isContainer, nextContainerId = () => 0, ...paneOpts } = opts;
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
  let open = false;
  const ensurePane = (): InventoryPaneHandle => {
    if (!pane) {
      pane = createInventoryPane(parent, {
        ...paneOpts,
        // The ✕ and the menu toggle flip the same flag (see statsBinding).
        onClose: () => {
          open = false;
          pane?.setVisible(false);
        },
        onSlotTap: (wireSlot, itemId, count) => {
          sheet?.close();
          const from = { position: inventorySlotPosition(wireSlot), thingId: itemId, stackPos: wireSlot };
          const backpack = wireSlot === PLAYER_BACKPACK_SLOT;
          const use = carriedItemUse(client, from, backpack || isContainer?.(itemId) === true, () => nextContainerId(backpack, itemId), count);
          if (backpack) {
            use?.onSelect();
            return;
          }
          const actions: ActionSheetAction[] = [...(use ? [use] : []), {
            // Targeting the backpack equipment slot puts the item
            // inside the equipped backpack (queryDestination). The
            // fromStackpos of an inventory thing is the slot number
            // itself — the server's own encode mirror
            // (Game::internalGetPosition) sets stackpos = pos.y.
            label: 'Unequip → backpack',
            onSelect: () => {
              try {
                client.send(protocol.actions.buildMoveThing(
                  inventorySlotPosition(wireSlot), itemId, wireSlot,
                  inventorySlotPosition(PLAYER_BACKPACK_SLOT), count ?? 1,
                ));
              } catch (e) {
                debugConsole?.warn('[jamera] unequip send failed:', e instanceof Error ? e.message : e);
              }
            },
          }];
          if (armUseWith) {
            actions.push({
              // Same stackpos-is-the-slot rule as the unequip move above.
              label: 'Use with…',
              onSelect: () => armUseWith(from),
            });
          }
          if (armTrade) {
            actions.push({
              label: 'Trade with…',
              onSelect: () => armTrade(from),
            });
          }
          if (isRotatable?.(itemId)) {
            actions.push({
              label: 'Rotate',
              onSelect: () => {
                try {
                  client.send(protocol.actions.buildRotateItem(from.position, itemId, wireSlot));
                } catch (e) {
                  debugConsole?.warn('[jamera] rotate send failed:', e instanceof Error ? e.message : e);
                }
              },
            });
          }
          selectedSlot = wireSlot;
          sheet = showActionSheet({ title: `#${itemId}`, parent, actions });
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
