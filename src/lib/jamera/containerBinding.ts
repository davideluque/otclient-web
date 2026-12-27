import { carriedItemMenu, lookAtCarried, piecesOf, takeIntoBackpack, useCarried, type CarriedItemOptions, type CarriedPlace } from './carriedItemMenu';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { ANY_SLOT, containerSlotOf, containerSlotPosition } from '../net/common/virtualPosition';
import type { ThingRef } from './interactions';
import { ContainerManager, windowNames, type OpenContainer } from '../containers';
import { closeLeftoverContainers } from '../leftoverContainers';
import { createContainerPane, type ContainerPaneHandle, type ContainerPaneOptions } from '../containerPane';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import type { SecondPress } from '../ui/secondPress';

/** So long the next thing waits for the answer to the one before: a late answer must not meet a new move. */
const ANSWER_MS = 8000;
/** To its own bag again, which the server may leave without an answer. */
const SAME_BAG_MS = 1000;

export interface ContainerBindingHandle {
  readonly manager: ContainerManager;
  /** Closes what the server still has open from before this session. */
  closeLeftovers(): void;
  closeAll(): void;
  /** The bags in view that a thing can go to; `inside`: the number of the one it lies in. */
  bags(inside?: number): ReturnType<NonNullable<CarriedPlace['bags']>>;
  /**
   * Moves a thing out of an open bag, after everything that is still under way there. False when it lies in none.
   * `send` gets its place at that moment, and returns false when it cannot go any more.
   */
  move(item: Readonly<MapTileItem>, send: (from: ThingRef) => boolean, sameBag?: boolean): boolean;
  /** Holds a place in a bag where something is let go: the same bag and the thing there, or null once either is gone. */
  hold(to: WirePosition): () => WirePosition | null;
  /** The server refused something, perhaps what was being taken: nothing more is taken by itself. */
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
  /** Neither closed, on its way out, nor another bag under the same number. */
  const isOpen = (window: OpenContainer): boolean => manager.get(window.id) === window && !manager.isClosing(window.id);
  const bags = (inside?: number) => {
    const names = windowNames(drawn());
    return manager.shown.filter(({ id, itemId }) => id === inside || !isBackpack(id) && opts.isBody?.(itemId) !== true)
      .map(window => ({ id: window.id, name: names.get(window.id) ?? window.name, here: window.id === inside, open: () => isOpen(window) }));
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
   * What was tapped in bodies or dragged out of bags, one at a time: a thing taken moves the others up, so the place of
   * the next one is only certain after the answer. The first is under way while `answer` runs.
   */
  let takes: { window: OpenContainer; item: Readonly<MapTileItem>; send(from: ThingRef): boolean; sameBag?: boolean }[] = [];
  let answer: ReturnType<typeof setTimeout> | undefined;
  /** Refused, or no answer: then nobody knows what lies where, so the rest waits for a new tap. */
  const stopTaking = (): void => {
    clearTimeout(answer);
    answer = undefined;
    takes = [];
  };
  const takeNext = (): void => {
    clearTimeout(answer);
    answer = undefined;
    if (!takes.length) return;
    const { window, item, send: go, sameBag } = takes[0];
    const next = (): void => { takes.shift(); takeNext(); };
    if (!go(itemFrom(window.id, window.items.indexOf(item), item))) { next(); return; }
    answer = setTimeout(sameBag ? next : stopTaking, sameBag ? SAME_BAG_MS : ANSWER_MS);
  };
  /** What is gone from its window was taken, by the player or somebody else. */
  const followTakes = (): void => {
    const first = takes[0];
    takes = takes.filter(({ window, item }) => isOpen(window) && window.items.includes(item));
    if (takes[0] !== first) takeNext();
  };
  const queue = (one: typeof takes[number]): void => {
    if (takes.some(other => other.item === one.item)) return; // It is on its way.
    takes.push(one);
    if (takes.length === 1) takeNext();
  };
  const take = (cid: number, item: MapTileItem): void => {
    const window = manager.get(cid);
    if (window) queue({ window, item, send: from => { takeIntoBackpack(client, from, piecesOf(opts, item.id, item.count)); return true; } });
  };
  const hold = (to: WirePosition): () => WirePosition | null => {
    const place = containerSlotOf(to), window = place && manager.get(place.id);
    if (!place) return () => to;
    const there = window?.items[place.slot];
    return () => {
      if (!window || !isOpen(window)) return null;
      if (!there) return containerSlotPosition(window.id, ANY_SLOT);
      const slot = window.items.indexOf(there);
      return slot < 0 ? null : containerSlotPosition(window.id, slot);
    };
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
      onItemTap: (cid, slot, item, mouse) => {
        const from = itemFrom(cid, slot, item);
        if (opts.offerItem?.(from)) return;
        if (isBody(cid)) take(cid, item); else if (!mouse) openMenu(cid, slot, item);
      },
      onItemMouse: (cid, slot, item, press) => {
        const from = itemFrom(cid, slot, item);
        if (press === 'menu') openMenu(cid, slot, item);
        else if (press === 'look') lookAtCarried(client, from);
        else useCarried(client, opts, from, item.count ?? 1, () => cid);
      },
      onItemMenu: openMenu,
      note: ({ id }) => !isBody(id) ? null : window.matchMedia?.('(pointer: coarse)').matches ? 'Tap to take, hold for more' : 'Click to take, right-click to use',
    });
    unsubscribe = manager.subscribe(() => {
      drawPane();
      // Container updates can prepend/remove items and shift stack positions.
      // Force the player to tap the freshly rendered slot before sending.
      closeSheet();
      followTakes();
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
    manager, bags, hold,
    move(item, send, sameBag) {
      const window = manager.list.find(one => isOpen(one) && one.items.includes(item));
      if (!window) return false;
      queue({ window, item, send, sameBag });
      return true;
    },
    refused: stopTaking,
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
      stopTaking();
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
