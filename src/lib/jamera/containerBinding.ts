import { carriedItemMenu, piecesOf, takeIntoBackpack, type CarriedItemOptions, type CarriedPlace } from './carriedItemMenu';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { containerSlotPosition } from '../net/common/virtualPosition';
import { ContainerManager, windowNames, type OpenContainer } from '../containers';
import { closeLeftoverContainers } from '../leftoverContainers';
import { createContainerPane, type ContainerPaneHandle, type ContainerPaneOptions } from '../containerPane';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import type { SecondPress } from '../ui/secondPress';

/** So long the next thing tapped in a body waits for the answer to the one before. */
const ANSWER_MS = 1500;

export interface ContainerBindingHandle {
  readonly manager: ContainerManager;
  /** Closes what the server still has open from before this session. */
  closeLeftovers(): void;
  closeAll(): void;
  /** The bags in view that a thing can go to; `inside`: the number of the one it lies in. */
  bags(inside?: number): ReturnType<NonNullable<CarriedPlace['bags']>>;
  /** The server refused something: a thing that was being taken stays, and the next one tapped goes. */
  refused(): void;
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
  /** Whether a kind of thing is a dead body: one tap takes from it. Null when the files do not say. */
  isBody?: (itemId: number) => boolean | null;
  /** Whether a kind of thing is a quiver, which is worn too but is not the backpack. */
  isQuiver?: (itemId: number) => boolean;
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
  const drawn = () => manager.shown.filter(container => !elsewhere.has(container.id));
  const drawPane = () => pane?.update(drawn());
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
  /** The window of the worn backpack itself, not of a bag in it. */
  const isBackpack = (id: number) => { const window = manager.get(id); return !!window?.fromWornSlot && !window.hasParent && !opts.isQuiver?.(window.itemId); };
  const bags = (inside?: number) => {
    const names = windowNames(drawn());
    return manager.shown.filter(({ id, itemId }) => id === inside || !isBackpack(id) && opts.isBody?.(itemId) !== true)
      .map(window => ({ id: window.id, name: names.get(window.id) ?? window.name, here: window.id === inside, open: () => manager.get(window.id) === window }));
  };
  const isBody = (id: number) => opts.isBody?.(manager.get(id)?.itemId ?? 0) ?? null;
  const itemFrom = (cid: number, slot: number, item: MapTileItem) => ({ position: containerSlotPosition(cid, slot), thingId: item.id, stackPos: slot });
  const openMenu = (cid: number, slot: number, item: MapTileItem, press?: SecondPress) => {
    const menu = carriedItemMenu(client, opts, itemFrom(cid, slot, item), item.count ?? 1, {
      toBackpack: isBackpack(cid) ? null : isBody(cid) === false ? 'To backpack' : 'Loot',
      windowId: () => cid, isWorn: opts.isWorn ?? (() => false), playerPosition: opts.playerPosition,
      bags: () => bags(cid), show: next => { sheet = showActionSheet({ ...next, parent }); },
    });
    closeSheet();
    sheet = showActionSheet({ ...menu, parent, finger: press?.pointer === undefined ? undefined : press });
  };
  /**
   * What was tapped in bodies, one at a time: a thing taken moves the others up, so the place of the next one is only
   * certain after the answer. The first is under way while `answer` runs.
   */
  let takes: { window: OpenContainer; item: MapTileItem }[] = [];
  let answer: ReturnType<typeof setTimeout> | undefined;
  const takeNext = (): void => {
    clearTimeout(answer);
    answer = undefined;
    for (; takes.length; takes.shift()) {
      const { window, item } = takes[0], slot = window.items.indexOf(item);
      if (slot < 0 || manager.get(window.id) !== window) continue;
      takeIntoBackpack(client, itemFrom(window.id, slot, item), piecesOf(opts, item.id, item.count));
      answer = setTimeout(answered, ANSWER_MS);
      return;
    }
  };
  /** The first one is done with, taken or not. */
  function answered(): void {
    takes.shift();
    takeNext();
  }
  const take = (cid: number, item: MapTileItem): void => {
    const window = manager.get(cid);
    if (!window || takes.some(one => one.item === item)) return;
    takes.push({ window, item });
    if (answer === undefined) takeNext();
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
        const from = itemFrom(cid, slot, item);
        if (opts.offerItem?.(from)) return;
        if (isBody(cid)) take(cid, item); else openMenu(cid, slot, item);
      },
      onItemMenu: openMenu,
      note: ({ id }) => !isBody(id) ? null : window.matchMedia?.('(pointer: coarse)').matches ? 'Tap to take, hold for more' : 'Click to take, right-click for more',
    });
    unsubscribe = manager.subscribe(() => {
      drawPane();
      // Container updates can prepend/remove items and shift stack positions.
      // Force the player to tap the freshly rendered slot before sending.
      closeSheet();
      const first = takes[0];
      if (first && (manager.get(first.window.id) !== first.window || !first.window.items.includes(first.item))) answered();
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
    manager, bags,
    refused() { if (answer !== undefined) answered(); },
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
      takes = [];
      clearTimeout(answer);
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
