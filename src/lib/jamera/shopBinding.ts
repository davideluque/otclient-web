import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import { ShopManager } from '../shop';
import { createShopPane, type ShopPaneHandle, type ShopPaneOptions } from '../shopPane';

export interface ShopBindingHandle {
  readonly manager: ShopManager;
  /** Has a shop of this name opened since the login? */
  hasOpened(name: string): boolean;
  /** Close the window as ✕ would (sends the close request); nothing open, nothing sent. */
  close(): void;
  /** The free capacity changed. */
  refresh(): void;
  destroy(): void;
}

export interface ShopBindingOptions {
  renderThumb?: ShopPaneOptions['renderThumb'];
  buttonName?: ShopPaneOptions['buttonName'];
  capacity?: ShopPaneOptions['capacity'];
  /** Who is being talked to, for protocols whose shop message has no name. */
  npcName?: () => string | null;
}

/**
 * Routes the npc shop packets (0x7A-0x7C, docs/protocol/npc-shop.md) into
 * a ShopManager. Registered after registerWireSkips so these handlers
 * override the discard consumers per opcode. With a `parent`, a shop pane
 * renders the window: confirming the selected entry sends a buy/sell
 * request (server id + subtype echoed from the catalog, never a price), ✕
 * sends the close request and dismisses locally; without one the binding
 * stays wire → state only (node-env tests). Fully separate from the
 * player-to-player trade binding (0x7D-0x7F).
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
  const opened = new Set<string>();

  let pane: ShopPaneHandle | null = null;
  let unsubscribe: (() => void) | null = null;
  let closeWindow: () => void = () => {};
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
      buttonName: opts.buttonName,
      capacity: opts.capacity,
      onClose: () => closeWindow(),
      onTrade: (side, item, amount) => send(side === 'buy'
        ? shop.buildBuy(item.serverId, item.subType, amount)
        : shop.buildSell(item.serverId, item.subType, amount)),
    });
    unsubscribe = manager.subscribe(() => pane?.update(manager.current));
  }

  dispatcher.on(ShopOpen, (p) => {
    manager.open(shop.parseOpen(p), opts.npcName?.() ?? undefined);
    if (manager.current) opened.add(manager.current.npcName);
  });
  dispatcher.on(ShopGoods, (p) => {
    manager.setGoods(shop.parseGoods(p));
  });
  dispatcher.on(ShopClose, () => {
    manager.close();
  });

  return {
    manager,
    hasOpened: name => opened.has(name),
    close: () => closeWindow(),
    refresh: () => pane?.refresh(),
    destroy: () => {
      dispatcher.off(ShopOpen);
      dispatcher.off(ShopGoods);
      dispatcher.off(ShopClose);
      unsubscribe?.();
      pane?.destroy();
      manager.clear();
    },
  };
}
