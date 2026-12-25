import { carriedItemUse } from './carriedItemUse';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { WirePosition } from '../net/common/types';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { ContainerManager } from '../containers';
import { closeLeftoverContainers } from '../leftoverContainers';
import { createContainerPane, type ContainerPaneHandle, type ContainerPaneOptions } from '../containerPane';
import { showActionSheet, type ActionSheetHandle, type ActionSheetAction } from '../actionSheet';
import type { ThingRef } from './interactions';

export interface ContainerBindingHandle {
  readonly manager: ContainerManager;
  /** Closes what the server still has open from before this session. */
  closeLeftovers(): void;
  closeAll(): void;
  /** Windows that are drawn somewhere else, by number. */
  leaveOut(ids: ReadonlySet<number>): void;
  destroy(): void;
}

export interface ContainerBindingOptions {
  isContainer?: (itemId: number) => boolean;
  renderThumb?: ContainerPaneOptions['renderThumb'];
  /**
   * Live player position, read when Drop is selected (the drop target
   * is the tile under the player). Absent (tests, pre-world mounts)
   * the sheet simply omits Drop.
   */
  playerPosition?: () => WirePosition;
  /**
   * Arms the canvas crosshair mode (InteractionsHandle.armUseWith) with
   * the tapped item as the 0x83 `from`. Absent (tests) the sheet omits
   * Use with… — same convention as playerPosition/Drop above.
   */
  armUseWith?: (from: ThingRef) => void;
  /** Arms a trade offer; the next world creature tap chooses the partner. */
  armTrade?: (from: ThingRef) => void;
  /** Whether the .dat marks an item id Rotatable; absent (tests) hides Rotate. */
  isRotatable?: (itemId: number) => boolean;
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
        const from = containerSlotPosition(cid, slot);
        const count = item.count ?? 1;
        const use = carriedItemUse(client, { position: from, thingId: item.id, stackPos: slot },
          opts.isContainer?.(item.id) === true, () => cid, count);
        const actions: ActionSheetAction[] = [
          ...(use ? [use] : []),
          {
            // The move target is the backpack *equipment slot*: with a
            // backpack equipped the server's queryDestination forwards
            // the item into that backpack, which is what looting means.
            label: 'Loot',
            onSelect: () => send(protocol.actions.buildMoveThing(
              from, item.id, slot, inventorySlotPosition(PLAYER_BACKPACK_SLOT), count,
            )),
          },
          {
            // The 0xB4 "You see …" answer already lands in the chat channel.
            label: 'Look',
            onSelect: () => send(protocol.actions.buildLookAt(from, item.id, slot)),
          },
        ];
        const armUseWith = opts.armUseWith;
        if (armUseWith) {
          actions.push({
            // Rope, shovel, rune: arm the crosshair — the next canvas
            // tap picks the 0x83 target.
            label: 'Use with…',
            onSelect: () => armUseWith({ position: from, thingId: item.id, stackPos: slot }),
          });
        }
        if (opts.armTrade) {
          actions.push({
            label: 'Trade with…',
            onSelect: () => opts.armTrade?.({ position: from, thingId: item.id, stackPos: slot }),
          });
        }
        if (opts.isRotatable?.(item.id)) {
          actions.push({
            label: 'Rotate',
            onSelect: () => send(protocol.actions.buildRotateItem(from, item.id, slot)),
          });
        }
        const playerPosition = opts.playerPosition;
        if (playerPosition) {
          actions.push({
            label: 'Drop',
            onSelect: () => send(protocol.actions.buildMoveThing(
              from, item.id, slot, playerPosition(), count,
            )),
          });
        }
        closeSheet();
        sheet = showActionSheet({ title: `#${item.id}`, actions, parent });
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
