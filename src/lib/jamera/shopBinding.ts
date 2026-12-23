import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { ShopItem } from '../net/common/types';
import { ShopManager } from '../shop';
import { createShopPane, isRepeatedActivation, padInput, type ShopPaneHandle, type ShopPaneOptions, type ShopSide } from '../shopPane';
import { showActionSheet, type ActionSheetHandle, type ActionSheetAction } from '../actionSheet';

export interface ShopBindingHandle {
  readonly manager: ShopManager;
  /** Close the window as ✕ would (sends the close request); nothing open, nothing sent. */
  close(): void;
  destroy(): void;
}

export interface ShopBindingOptions {
  renderThumb?: ShopPaneOptions['renderThumb'];
  padLegend?: ShopPaneOptions['padLegend'];
  /** Who is being talked to, for protocols whose shop message has no name. */
  npcName?: () => string | null;
}

/** Server-side bound (SHOPMODULE_MAX_WINDOW_AMOUNT); requests above it are rejected. */
const MAX_AMOUNT = 100;
const AMOUNT_STEPS = [1, 5, 10, 25, 50, 100];

/**
 * Routes the npc shop packets (0x7A-0x7C, docs/protocol/npc-shop.md) into
 * a ShopManager. Registered after registerWireSkips so these handlers
 * override the discard consumers per opcode. With a `parent`, a shop pane
 * renders the window: tapping an entry opens an amount sheet that sends a
 * buy/sell request (server id + subtype echoed from the catalog, never a
 * price), ✕ sends the close request and dismisses locally; without one the
 * binding stays wire → state only (node-env tests). Fully separate from
 * the player-to-player trade binding (0x7D-0x7F).
 */
export function bindShop(
  client: GameClient,
  parent?: HTMLElement,
  opts: ShopBindingOptions = {},
): ShopBindingHandle | null {
  const protocol = client.getProtocol();
  const shop = protocol.shop;
  // Canonical protocols have no NPC shop window; nothing to bind.
  const { ShopOpen, ShopGoods, ShopClose } = protocol.serverOpcodes;
  if (!shop || ShopOpen === undefined || ShopGoods === undefined || ShopClose === undefined) return null;
  const dispatcher = client.getDispatcher();
  const manager = new ShopManager();

  let pane: ShopPaneHandle | null = null;
  let unsubscribe: (() => void) | null = null;
  let sheet: ActionSheetHandle | null = null;
  const closeSheet = (): void => {
    sheet?.close();
    sheet = null;
  };
  // Enter/Space currently held. A sheet opened by a press still held must not
  // take that same press (or its key repeat) as "Buy 1": it needs a fresh press.
  const held = new Set<string>();
  const activationKey = (key: string) => key === 'Enter' || key === ' ';
  const onKeyDown = (e: KeyboardEvent): void => { if (activationKey(e.key)) held.add(e.key); };
  const onKeyUp = (e: KeyboardEvent): void => { held.delete(e.key); };
  const onBlur = (): void => held.clear();
  let closeWindow: () => void = () => {};
  if (parent) {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
  }

  if (parent) {
    const send = (packet: Parameters<GameClient['send']>[0]): void => {
      try {
        client.send(packet);
      } catch (e) {
        debugConsole?.warn('[jamera] shop send failed:', e instanceof Error ? e.message : e);
      }
    };
    closeWindow = () => {
      if (!manager.current) return;
      send(shop.buildClose());
      // The server clears the session silently (no 0x7C echo) — drop
      // the window locally.
      manager.close();
    };
    pane = createShopPane(parent, {
      renderThumb: opts.renderThumb,
      padLegend: opts.padLegend,
      onClose: () => closeWindow(),
      onItemTap: (side: ShopSide, item: ShopItem, ownedCount: number) => {
        const unitPrice = side === 'buy' ? item.buyPrice : item.sellPrice;
        const cap = side === 'sell' ? Math.min(ownedCount, MAX_AMOUNT) : MAX_AMOUNT;
        if (cap <= 0) return;
        const amounts = AMOUNT_STEPS.filter((n) => n <= cap);
        if (amounts.at(-1) !== cap) amounts.push(cap);
        const actions: ActionSheetAction[] = amounts.map((amount) => ({
          label: `${side === 'buy' ? 'Buy' : 'Sell'} ${amount} — ${unitPrice * amount} gp`,
          onSelect: () => send(side === 'buy'
            ? shop.buildBuy(item.serverId, item.subType, amount)
            : shop.buildSell(item.serverId, item.subType, amount)),
        }));
        closeSheet();
        // Closing the sheet, by choice or ○, hands controller focus back to the entry.
        // Keys already down when the sheet opened belong to the press that opened it.
        const stale = new Set(held);
        const release = (e: KeyboardEvent): void => { stale.delete(e.key); };
        window.addEventListener('keyup', release, true);
        sheet = showActionSheet({ title: item.name, actions, parent, onClose: () => {
          window.removeEventListener('keyup', release, true);
          pane?.refocus();
        } });
        const sheetEl = sheet.el;
        sheetEl.addEventListener('keydown', (e) => {
          if (isRepeatedActivation(e) || activationKey(e.key) && stale.has(e.key)) { e.preventDefault(); e.stopPropagation(); }
        }, true);
        if (padInput()) sheetEl.querySelector('button')?.focus();
      },
    });
    unsubscribe = manager.subscribe(() => {
      pane?.update(manager.current);
      // Goods/catalog updates can change owned counts and prices under
      // the sheet; force a fresh tap on the re-rendered row.
      closeSheet();
    });
  }

  dispatcher.on(ShopOpen, (p) => {
    manager.open(shop.parseOpen(p), opts.npcName?.() ?? undefined);
  });
  dispatcher.on(ShopGoods, (p) => {
    manager.setGoods(shop.parseGoods(p));
  });
  dispatcher.on(ShopClose, () => {
    manager.close();
  });

  return {
    manager,
    close: () => closeWindow(),
    destroy: () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      dispatcher.off(ShopOpen);
      dispatcher.off(ShopGoods);
      dispatcher.off(ShopClose);
      unsubscribe?.();
      closeSheet();
      pane?.destroy();
      manager.clear();
    },
  };
}
