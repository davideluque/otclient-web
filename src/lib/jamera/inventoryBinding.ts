import { carriedItemMenu, mouseOnItem, openCarried, pressUses, type CarriedItemOptions, type CarriedMenu, type CarriedPlace } from './carriedItemMenu';
import { bindInventoryPage, type InventoryPageHost } from './inventoryPageBinding';
import { createInventoryPane, slotName, type InventoryPaneHandle, type InventoryPaneOptions } from '../inventoryPane';
import type { MapTileItem } from '../net/common/types';
import type { GameClient } from '../net/common/GameClient';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { ThingRef } from './interactions';
import type { ItemMoves } from './itemMoves';
import { itemAmount } from '../items/itemAmount';
import { rememberWindow, wasOpen } from '../openWindows';
import type { Press } from '../ui/holdPress';
import { withShortWays } from '../ui/mouseRules';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';

/**
 * Feeds the inventory pane from live equipment packets, replacing #146's
 * discard consumers: 0x78 InventorySet (U8 slot + item) and 0x79
 * InventoryClear (U8 slot). Tapping a filled slot opens its action sheet
 * or directly toggles the equipped backpack. Registered after registerWireSkips so these handlers
 * override per opcode.
 */
export interface InventoryBindingHandle {
  readonly items: ReadonlyMap<number, Readonly<MapTileItem>>;
  subscribeItems(listener: () => void): () => void;
  show(): void;
  usePage(host: InventoryPageHost): void;
  /** The bag button of a phone: the backpack in a small window, or all of them closed. */
  toggleBags(): void;
  /** The bags to draw over the game on a phone, the backpack first; null while the page has them. */
  smallWindows(): ReturnType<ReturnType<typeof bindInventoryPage>['smallWindows']>;
  closePage(): void;
  redraw(): boolean;
  /** Open or closed as remembered: side panels start with it open. */
  restore(): void;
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
  /** The same for a use of it. */
  use?: ItemMoves['use'];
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

  let page: ReturnType<typeof bindInventoryPage> | null = null;
  let onPhone = () => false;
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
    if (!onPhone()) ensurePane().setSlot(name,item?.id ?? null,item?.count);
    page?.wornChanged(wireSlot);
    for (const listener of listeners) listener();
  };
  const worn = (wireSlot: number, itemId: number) => ({ position: inventorySlotPosition(wireSlot), thingId: itemId, stackPos: wireSlot });
  const windowId = (wireSlot: number, itemId: number) => () => nextContainerId(wireSlot === PLAYER_BACKPACK_SLOT, itemId);
  const useOf = (wireSlot: number, itemId: number) => (run: (from: ThingRef) => void): void => {
    const item = items.get(wireSlot);
    if (item && opts.use) opts.use(item, run); else run(worn(wireSlot, itemId));
  };
  const place = (wireSlot: number, itemId: number, press: Press | null): CarriedPlace => {
    const item = items.get(wireSlot), { move } = opts;
    return {
      ...move && item ? { move: send => move(item, send) } : {}, use: useOf(wireSlot, itemId),
      item, toBackpack: wireSlot === PLAYER_BACKPACK_SLOT ? null : 'Unequip → backpack',
      windowId: windowId(wireSlot, itemId), bags: opts.bags, show: menu => openMenu(wireSlot, menu, press),
    };
  };
  const answers = (wireSlot: number, itemId: number, count: number | undefined, press: Press | null) =>
    carriedItemMenu(client, opts, worn(wireSlot, itemId), itemAmount({ id: itemId, count }), place(wireSlot, itemId, press));
  const openMenu = (wireSlot: number, menu: CarriedMenu, press: Press | null, stayed = false): ActionSheetHandle => {
    const mouse = press?.by === 'mouse' ? press : undefined, finger = stayed && !mouse ? press! : undefined;
    sheet?.close();
    selectedSlot = wireSlot;
    sheet = showActionSheet({ ...menu, actions: mouse && !opts.oneButton ? withShortWays(menu.actions) : menu.actions, parent, mouse, finger });
    return sheet;
  };
  const tapSlot = (wireSlot: number, itemId: number, count: number | undefined, press: Press | null): void => {
    if (wireSlot === PLAYER_BACKPACK_SLOT) useOf(wireSlot, itemId)(from => openCarried(client, from, windowId(wireSlot, itemId)));
    else if (!opts.offerItem?.(worn(wireSlot, itemId))) {
      const all = answers(wireSlot, itemId, count, press);
      if (pressUses(opts, all, itemId, press)) all.use!(); else openMenu(wireSlot, all.menu, press);
    }
  };
  let open = wasOpen('inventory');
  const computerWindow = () => !onPhone() && !page?.controller() && !opts.oneButton;
  const setOpen = (visible: boolean) => {
    open = visible;
    if (computerWindow()) rememberWindow('inventory', open);
    if (pane) pane.setVisible(open); else ensurePane();
  };
  const ensurePane = (): InventoryPaneHandle => {
    if (!pane) {
      pane = createInventoryPane(parent, {
        ...opts,
        onClose: () => setOpen(false),
        onSlotTap: tapSlot,
        onSlotHold: (wireSlot, itemId, count, press) => openMenu(wireSlot, answers(wireSlot, itemId, count, press).menu, press, true),
        onSlotMouse: opts.oneButton ? undefined : (wireSlot, itemId, count, press, event) => {
          const at = { by: 'mouse', x: event.clientX, y: event.clientY } as const, all = answers(wireSlot, itemId, count, at);
          mouseOnItem(press, event, opts, all, () => tapSlot(wireSlot, itemId, count, at), () => openMenu(wireSlot, all.menu, at));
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
    usePage(host) {
      onPhone = host.active;
      page = bindInventoryPage(client, parent, host, items, (slot, item, press) => place(slot, item.id, press), openMenu);
      // Only restore the computer window. A later redraw must not open a page on login.
      if (!computerWindow()) open = false;
      else if (open) ensurePane();
    },
    closePage: () => page?.close(),
    toggleBags: () => page?.toggleBags(),
    smallWindows: () => page?.smallWindows() ?? null,
    redraw() {
      if (!page) return false;
      const pageWasOpen = page.visible;
      if (page.controller()) {
        page.close();
        return pageWasOpen;
      }
      if (onPhone()) {
        // In a column it covered nothing, so the page does not come over the game by itself either.
        const docked = !!pane?.el.closest('.side');
        pane?.setVisible(false);
        if (open && !docked) page.show();
        open = false;
        page.changed();
      } else {
        open ||= page.visible || computerWindow() && wasOpen('inventory');
        page.leave();
        const view = ensurePane();
        for (let slot = 1; slot <= 10; slot++) {
          const item = items.get(slot);
          view.setSlot(slotName(slot)!, item?.id ?? null, item?.count);
        }
        view.setVisible(open);
      }
      return pageWasOpen;
    },
    restore() {
      if (!computerWindow() || open === wasOpen('inventory')) return;
      open = !open;
      ensurePane().setVisible(open);
    },
    show: () => {
      if (onPhone()) { page?.show(); return; }
      open = true;
      ensurePane().setVisible(open);
    },
    get visible() { return onPhone() ? !!page?.visible : open && (pane?.el.getClientRects().length ?? 0) > 0; },
    toggle: () => {
      if (onPhone()) { if (page?.visible) page.close(); else page?.show(); return; }
      setOpen(!open);
    },
    destroy: () => {
      dispatcher.off(op.InventorySet);
      dispatcher.off(op.InventoryClear);
      sheet?.close();
      page?.destroy();
      pane?.destroy();
      listeners.clear();
      items.clear();
    },
  };
}
