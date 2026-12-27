import { carriedItemMenu, type CarriedItemOptions } from './carriedItemMenu';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { WirePosition } from '../net/common/types';
import { containerSlotPosition } from '../net/common/virtualPosition';
import { ContainerManager } from '../containers';
import { closeLeftoverContainers } from '../leftoverContainers';
import { createContainerPane, type ContainerPaneHandle, type ContainerPaneOptions } from '../containerPane';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';

export interface ContainerBindingHandle {
  readonly manager: ContainerManager;
  /** Closes what the server still has open from before this session. */
  closeLeftovers(): void;
  closeAll(): void;
  /** Windows that are drawn somewhere else, by number. */
  leaveOut(ids: ReadonlySet<number>): void;
  destroy(): void;
}

export interface ContainerBindingOptions extends CarriedItemOptions {
  renderThumb?: ContainerPaneOptions['renderThumb'];
  /**
   * Live player position, read when Drop is selected (the drop target
   * is the tile under the player). Absent (tests, pre-world mounts)
   * the sheet simply omits Drop.
   */
  playerPosition?: () => WirePosition;
  /** Whether something is worn in a wire slot: Wear leaves a worn backpack where it is. */
  isWorn?: (slot: number) => boolean;
}

/**
 * Routes the five server container packets (0x6E–0x72) into a
 * ContainerManager. Registered after registerWireSkips so these handlers
 * override the discard consumers per opcode. With a `parent`, a container
 * pane renders the manager: ✕ sends 0x87, ⬆ sends 0x88, and tapping an
 * item opens its action sheet; without one the binding
 * stays wire → state only (node-env tests).
 */
export function bindContainers(
  client: GameClient,
  parent?: HTMLElement,
  opts: ContainerBindingOptions = {},
): ContainerBindingHandle {
  const protocol = client.getProtocol();
  const dispatcher = client.getDispatcher();
  const op = protocol.serverOpcodes;
  const manager = new ContainerManager();

  let pane: ContainerPaneHandle | null = null;
  let unsubscribe: (() => void) | null = null;
  let elsewhere: ReadonlySet<number> = new Set();
  const drawPane = () => pane?.update(manager.shown.filter(container => !elsewhere.has(container.id)));
  let sheet: ActionSheetHandle | null = null;
  const closeSheet = (): void => {
    sheet?.close();
    sheet = null;
  };
  const send = (packet: Parameters<GameClient['send']>[0], fromPlayer = true): boolean => {
    try {
      return client.send(packet, fromPlayer) !== false;
    } catch (e) {
      debugConsole?.warn('[jamera] container send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  };
  let leftovers: ReturnType<typeof closeLeftoverContainers> | null = null;
  const requestClose = (id: number) => {
    if (manager.hideKept(id)) return;
    if (send(protocol.containers.buildClose(id))) manager.markClosing(id);
  };
  if (parent) {
    pane = createContainerPane(parent, {
      renderThumb: opts.renderThumb,
      onClose: requestClose,
      onUp: (cid) => { send(protocol.containers.buildUp(cid)); },
      onItemTap: (cid, slot, item) => {
        const from = { position: containerSlotPosition(cid, slot), thingId: item.id, stackPos: slot };
        if (opts.offerItem?.(from)) return;
        const menu = carriedItemMenu(client, opts, from, item.count ?? 1, {
          toBackpack: 'Loot', windowId: () => cid, isWorn: opts.isWorn ?? (() => false), playerPosition: opts.playerPosition,
        });
        closeSheet();
        sheet = showActionSheet({ ...menu, parent });
      },
    });
    unsubscribe = manager.subscribe(() => {
      drawPane();
      // Container updates can prepend/remove items and shift stack positions.
      // Force the player to tap the freshly rendered slot before sending.
      closeSheet();
    });
  }

  dispatcher.on(op.ContainerOpen, (p) => {
    manager.open(protocol.containers.parseOpen(p));
  });
  dispatcher.on(op.ContainerClose, (p) => {
    const id = protocol.containers.parseClose(p);
    if (!leftovers?.answered(id)) manager.close(id);
  });
  dispatcher.on(op.ContainerAddItem, (p) => {
    const { containerId, item } = protocol.containers.parseAddItem(p);
    manager.addItem(containerId, item);
  });
  dispatcher.on(op.ContainerUpdateItem, (p) => {
    const { containerId, slot, item } = protocol.containers.parseUpdateItem(p);
    manager.updateItem(containerId, slot, item);
  });
  dispatcher.on(op.ContainerRemoveItem, (p) => {
    const { containerId, slot } = protocol.containers.parseRemoveItem(p);
    manager.removeItem(containerId, slot);
  });

  return {
    manager,
    closeLeftovers() {
      leftovers?.stop();
      leftovers = closeLeftoverContainers(manager, id => send(protocol.containers.buildClose(id), false));
    },
    leaveOut(ids) {
      if (ids.size === elsewhere.size && [...ids].every(id => elsewhere.has(id))) return;
      elsewhere = ids;
      drawPane();
    },
    closeAll() { for (const container of manager.list) requestClose(container.id); },
    destroy: () => {
      leftovers?.stop();
      dispatcher.off(op.ContainerOpen);
      dispatcher.off(op.ContainerClose);
      dispatcher.off(op.ContainerAddItem);
      dispatcher.off(op.ContainerUpdateItem);
      dispatcher.off(op.ContainerRemoveItem);
      // The handle exposes `manager` — dropping the subscription keeps a
      // retained manager from pinning the destroyed pane's DOM.
      unsubscribe?.();
      closeSheet();
      pane?.destroy();
      manager.clear();
    },
  };
}
