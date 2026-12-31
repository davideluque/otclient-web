import { carriedItemMenu, mouseOnItem, openCarried, pressUses, takeIntoBackpack, type CarriedItemOptions, type CarriedMenu, type CarriedPlace } from './carriedItemMenu';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { ANY_SLOT, containerSlotOf, containerSlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { carriedThings } from './carriedThings';
import type { ThingRef } from './interactions';
import { createItemMoves, type ItemMoves, type ItemPlace, type SendMove } from './itemMoves';
import { ContainerManager, windowNames, type KnownWindows, type OpenContainer } from '../containers';
import { closeLeftoverContainers } from '../leftoverContainers';
import { rememberWindow, wasOpen } from '../openWindows';
import { createBodyRow, type BodyRowHandle } from '../bodyRow';
import { createContainerPane, type ContainerPaneHandle, type ContainerPaneOptions } from '../containerPane';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import { itemAmount } from '../items/itemAmount';
import type { Press } from '../ui/holdPress';
import { deedOf, withShortWays } from '../ui/mouseRules';

/** Where a thing from the floor goes to: the window of a bag, or a slot of the player. `isBag`: onto a bag, and so into it. */
export interface CarriedTarget { window: number | null; slot: number | null; isBag: boolean }

export interface ContainerBindingHandle {
  readonly manager: ContainerManager;
  /**
   * Closes what the server still has open from before this session. `keep`: not what it describes by itself.
   * `known`: the windows as they were when the connection was lost.
   */
  closeLeftovers(keep?: boolean, known?: KnownWindows | null): void;
  closeAll(): void;
  /** The bags in view that a thing can go to, never a dead body; `inside`: the number of the one it lies in. */
  bags(inside?: number): ReturnType<NonNullable<CarriedPlace['bags']>>;
  /**
   * Moves a thing out of an open bag, off the player or from the floor (`place`), after everything that is still under way.
   * `to`: for a thing from the floor, unless it goes to the floor again.
   */
  move(item: Readonly<MapTileItem>, send: SendMove, place?: ItemPlace, to?: CarriedTarget): void;
  /** Where a thing in an open bag or on the player lies now, or null. */
  find(item: Readonly<MapTileItem>): ThingRef | null;
  /** Keeps to a slot of a bag or of the player where something was let go: null once the bag, or what lay in the slot, is another one. */
  hold(to: WirePosition): () => WirePosition | null;
  /** Uses such a thing at once, or after the moves that are under way. */
  use: ItemMoves['use'];
  noteUse: ItemMoves['noteUse'];
  whenSent: ItemMoves['whenSent'];
  readonly bodies: ReadonlySet<number>;
  close(id: number): void;
  up(id: number): void;
  take(item: MapTileItem): void;
  place(cid: number, slot: number, item: MapTileItem, press: Press | null): CarriedPlace;
  openMenu(item: MapTileItem, menu: CarriedMenu, press: Press | null, stayed?: boolean): ActionSheetHandle;
  /** What the player wears has changed. */
  followMoves(): void;
  /** The server refused something, perhaps what was being taken: nothing more is taken by itself. */
  refused(): void;
  /** Windows that are drawn somewhere else, by number. */
  leaveOut(ids: ReadonlySet<number>): void;
  /** Draws everything again, after `onPhone` has changed. */
  redraw(): void;
  /** Opens the backpack, if it is remembered as open. */
  restore(): void;
  destroy(): void;
}

export interface ContainerBindingOptions extends CarriedItemOptions {
  /** What the player wears, by slot: it moves in turn with what lies in bags. */
  worn?: () => ReadonlyMap<number, Readonly<MapTileItem>>;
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
  /** Whether the inventory is one page: then open bodies are one low row (bodyRow.ts), and an empty one closes by itself. */
  onPhone?: () => boolean;
  /** A controller needs the window number that came back from the server. */
  onField?: (id: number, itemId: number) => void;
  /** Only a computer remembers the backpack window. */
  onComputer?: () => boolean;
  /** The bags that stand over the game on a phone, in this order, and what the button does that puts one beside the backpack. Null: none. */
  smallWindows?: () => { list: OpenContainer[]; beside?: () => void } | null;
  /** Something that was to be moved is gone, or has nowhere to go. */
  onLost?: () => void;
}

/** An empty body stays this long in the row: one sees that it is empty, and a tap too many does not reach the game below. */
const EMPTY_MS = 900;

/**
 * Routes the five server container packets (0x6E–0x72) into a
 * ContainerManager. Registered after registerWireSkips so these handlers
 * override the discard consumers per opcode. With a `parent`, a container
 * pane renders the manager: ✕ sends 0x87, ⬆ sends 0x88, a tap on an item
 * takes it from a dead body and opens its action sheet anywhere else, and a
 * finger that stays opens the sheet everywhere; without one the binding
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

  let pane: ContainerPaneHandle | null = null, row: BodyRowHandle | null = null;
  let unsubscribe: (() => void) | null = null, stopKept: (() => void) | null = null;
  let elsewhere: ReadonlySet<number> = new Set();
  const drawn = () => opts.onPhone?.() ? manager.shown : manager.shown.filter(container => !elsewhere.has(container.id));
  /** The windows in the low row for a finger. */
  let low: ReadonlySet<number> = new Set();
  /** A body, or a bag in one. Where nobody knows what is around a bag, it stays where the window with its number was. */
  const isLow = ({ id, itemId, hasParent, onFloor, field }: OpenContainer): boolean => !field && (opts.isBody?.(itemId) === true
    || hasParent && (onFloor?.outermost === undefined ? low.has(id) : opts.isBody?.(onFloor.outermost) === true));
  const emptied = new Map<OpenContainer, ReturnType<typeof setTimeout>>();
  const closeEmpty = (body: OpenContainer): void => {
    if (body.items.length || body.hasParent) {
      clearTimeout(emptied.get(body));
      emptied.delete(body);
    } else if (!emptied.has(body)) {
      emptied.set(body, setTimeout(() => {
        emptied.delete(body);
        if (low.has(body.id) && isOpen(body)) requestClose(body.id);
      }, EMPTY_MS));
    }
  };
  const drawPane = () => {
    const all = drawn(), names = windowNames(all), phone = opts.onPhone?.(), bodies = phone ? all.filter(isLow) : [];
    low = new Set(bodies.map(({ id }) => id));
    row?.update(bodies, names);
    const small = phone ? opts.smallWindows?.() ?? { list: [] } : undefined;
    pane?.update(small ? small.list : all, names, small);
    bodies.forEach(closeEmpty);
  };
  let sheet: ActionSheetHandle | null = null, sheetItem: Readonly<MapTileItem> | null = null, sheetBags = '';
  const closeSheet = (): void => {
    sheet?.close();
    sheet = sheetItem = null;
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
  const isOpen = (window: OpenContainer): boolean =>
    manager.get(window.id) === window && !manager.isClosing(window.id) && !manager.isReplaced(window);
  /** Where a thing lies in one of these windows or on the player. */
  const placeIn = (windows: OpenContainer[], item: Readonly<MapTileItem>) =>
    carriedThings({ list: windows, kept: undefined }, opts.worn?.() ?? new Map()).find(thing => thing.item === item)?.from ?? null;
  /** With the quiver that stays open in the background. */
  const allWindows = () => [...new Set([...manager.list, ...manager.kept ? [manager.kept] : []])];
  const find = (item: Readonly<MapTileItem>) => placeIn(allWindows().filter(isOpen), item);
  const moves = createItemMoves(find, item => placeIn(allWindows(), item) !== null, () => opts.onLost?.());
  /** The thing from the floor that is under way, and whether it has come to a bag or to the player. */
  let coming: { id: number; to?: CarriedTarget; came: boolean } | null = null;
  /**
   * Something is new in a window, or in a slot of the player. Only where it was let go: somebody else can put the same kind into a
   * body that is open too. A pile that shrinks was shot from or used, and is not what comes.
   */
  const arrived = (item: Readonly<MapTileItem>, before: Readonly<MapTileItem> | undefined, window: number | null, slot: number | null): void => {
    if (!coming || (coming.to?.window ?? null) !== window) return;
    const more = before?.id === item.id ? itemAmount(item) - itemAmount(before) : 1;
    // In its own slot it may look different once it is worn, or like the one that it takes the place of.
    if (slot !== null && slot === coming.to?.slot ? more >= 0 : item.id === coming.id && more > 0) coming.came = true;
  };
  /**
   * Somebody else can take a thing from the floor, or change it, while the move is on its way. So it is only answered when it also
   * came: that moves all the others in a bag. Nothing is told of what goes into a closed bag, and there nothing moves: as after a use,
   * the next one waits a moment.
   */
  const move: ContainerBindingHandle['move'] = (item, send, place, to) => {
    if (!place) { moves.move(item, send); return; }
    const mine: NonNullable<typeof coming> = { id: item.id, to, came: false };
    const watch = (): void => {
      dispatcher.nextFrame(() => {
        if (coming !== mine) return;
        if (place.isThere()) mine.came = false; // That was in a message before: something else.
        setTimeout(() => { if (!moves.look() && coming === mine) coming = null; });
        watch();
      });
    };
    moves.move(item, from => {
      if (!send(from)) return false;
      if (to) manager.tookOffFloor(item.id, from.position);
      coming = mine;
      watch();
      return true;
    }, {
      now: () => place.now(),
      isThere: () => {
        if (place.isThere() || (to && !to.isBag && !mine.came)) return true;
        if (to && !mine.came) moves.noteUse();
        coming = null;
        return false;
      },
    });
  };
  // Using a bag twice closes it. Wait for every old window's close to go out
  // and for the worn slot, whichever comes last. The player may get there first.
  const matchesPack = (bag: OpenContainer) => !bag.hasParent && !bag.onFloor && bag.fromWornSlot !== false
    && bag.itemId === opts.worn?.().get(PLAYER_BACKPACK_SLOT)?.id;
  let reopen = false;
  const restoreBackpack = () => {
    if (!reopen) return;
    const item = opts.worn?.().get(PLAYER_BACKPACK_SLOT);
    if (!item) return;
    reopen = false;
    if (!opts.onComputer?.() || manager.awaitingWorn || manager.list.some(matchesPack)) return;
    const from = find(item);
    if (from) openCarried(client, from, () => manager.nextFreeId(true, true), false);
  };
  const restore = () => {
    reopen = wasOpen('backpack') && !!opts.onComputer?.();
    restoreBackpack();
  };
  let wornBefore = new Map(opts.worn?.());
  const followMoves = (): void => {
    const worn = new Map(opts.worn?.());
    for (const [slot, item] of worn) if (wornBefore.get(slot) !== item) arrived(item, wornBefore.get(slot), null, slot);
    wornBefore = worn;
    moves.follow();
    restoreBackpack();
  };
  const hold = (to: WirePosition): () => WirePosition | null => {
    const slot = containerSlotOf(to);
    if (!slot) {
      const worn = opts.worn?.().get(to.y);
      return () => opts.worn?.().get(to.y) === worn ? to : null;
    }
    const window = manager.get(slot.id), there = window?.items[slot.slot];
    return () => {
      if (!window || !isOpen(window)) return null;
      const now = there && !window.field ? window.items.indexOf(there) : ANY_SLOT;
      return now < 0 ? null : containerSlotPosition(window.id, now);
    };
  };
  const isBody = (id: number) => {
    const bag = manager.get(id);
    return bag?.field ? false : opts.isBody?.(bag?.itemId ?? 0) ?? null;
  };
  /** The server lets nothing into a locker or depot chest itself: things go into the chest's numbered boxes. */
  const refusesAll = ({ items }: OpenContainer) => items.some(({ id }) => /^depot (chest|box)\b/i.test(opts.nameOf?.(id) ?? ''));
  const bags = (inside?: number) => {
    const names = windowNames(drawn());
    return manager.shown.filter(window => !window.field && isBody(window.id) !== true && (window.id === inside || !isBackpack(window.id) && !refusesAll(window)))
      .map(window => ({ id: window.id, name: names.get(window.id) ?? window.name, here: window.id === inside, open: () => isOpen(window) }));
  };
  /** Two of the same name are numbered, and the numbers move up when one closes. */
  const bagNames = () => bags().map(({ id, name }) => `${id} ${name}`).join();
  const itemFrom = (cid: number, slot: number, item: MapTileItem) => ({ position: containerSlotPosition(cid, slot), thingId: item.id, stackPos: slot });
  const place = (cid: number, slot: number, item: MapTileItem, press: Press | null): CarriedPlace => ({
    item, toBackpack: isBackpack(cid) ? null : isBody(cid) === false ? 'To backpack' : 'Loot',
    move: send => moves.move(item, send), use: run => moves.use(item, run),
    windowId: () => { manager.awaitOther(cid, true, item.id); return cid; }, newWindowId: () => manager.nextFreeId(false, false, containerSlotPosition(cid, slot)),
    isWorn: opts.isWorn ?? (() => false), playerPosition: opts.playerPosition,
    bags: () => bags(cid), show: menu => openMenu(item, menu, press), now: () => placeIn(manager.shown, item),
  });
  const answers = (cid: number, slot: number, item: MapTileItem, press: Press | null) =>
    carriedItemMenu(client, opts, itemFrom(cid, slot, item), itemAmount(item), place(cid, slot, item, press));
  const openMenu = (item: MapTileItem, menu: CarriedMenu, press: Press | null, stayed = false): ActionSheetHandle => {
    const mouse = press?.by === 'mouse' ? press : undefined, finger = stayed && !mouse ? press! : undefined;
    closeSheet();
    sheetItem = item;
    sheetBags = bagNames();
    sheet = showActionSheet({ ...menu, actions: mouse && !opts.oneButton ? withShortWays(menu.actions) : menu.actions, parent, mouse, finger });
    return sheet;
  };
  const take = (item: MapTileItem): void => { moves.move(item, from => takeIntoBackpack(client, from, itemAmount(item))); };
  const tapItem = (cid: number, slot: number, item: MapTileItem, press: Press | null): void => {
    if (opts.offerItem?.(itemFrom(cid, slot, item))) return;
    if ((isBody(cid) || low.has(cid)) && !opts.isAiming?.()) { take(item); return; }
    const all = answers(cid, slot, item, press);
    if (pressUses(opts, all, item.id, press)) all.use!(); else openMenu(item, all.menu, press);
  };
  let leftovers: ReturnType<typeof closeLeftoverContainers> | null = null;
  const requestClose = (id: number) => {
    if (manager.hideKept(id)) return;
    // The server can have reopened it itself, without a request from the worn slot.
    const bag = manager.get(id);
    if (bag && matchesPack(bag) && opts.onComputer?.()) rememberWindow('backpack', false);
    if (send(protocol.containers.buildClose(id))) manager.markClosing(id);
  };
  const up = (cid: number) => { if (send(protocol.containers.buildUp(cid))) manager.awaitOther(cid); };
  if (parent) {
    const inWindows: ContainerPaneOptions = {
      renderThumb: opts.renderThumb,
      onClose: requestClose,
      onUp: up,
      onItemTap: tapItem,
      onItemHold: (cid, slot, item, press) => {
        // The window can close while the finger is still down.
        if (placeIn(manager.shown.filter(isOpen), item)) openMenu(item, answers(cid, slot, item, press).menu, press, true);
      },
      onItemMouse: opts.oneButton ? undefined : (cid, slot, item, press, event) => {
        const at = { by: 'mouse', x: event.clientX, y: event.clientY } as const, all = answers(cid, slot, item, at);
        mouseOnItem(press, event, opts, all, () => tapItem(cid, slot, item, at), () => openMenu(item, all.menu, at));
      },
      note: ({ id }) => !isBody(id) ? null : window.matchMedia?.('(pointer: coarse)').matches ? 'Tap to take, hold for more'
        : 'Click to take, ' + (opts.oneButton ? 'hold' : deedOf('right', 'thing') === 'menu' ? 'right click' : 'Ctrl + click') + ' for more',
    };
    pane = createContainerPane(parent, inWindows);
    row = createBodyRow(parent, inWindows);
    let backpackOpen = false;
    unsubscribe = manager.subscribe(() => {
      const open = manager.shown.some(bag => isBackpack(bag.id));
      if (open !== backpackOpen && opts.onComputer?.()) rememberWindow('backpack', open);
      backpackOpen = open;
      drawPane();
      // What the menu does follows its thing to a new place. Changed, gone or behind a closed window, it is not the thing that was tapped.
      if (sheetItem && (!placeIn(manager.shown.filter(isOpen), sheetItem) || sheetBags !== bagNames())) closeSheet();
      moves.follow();
    });
    stopKept = manager.subscribeKept(moves.follow);
  }

  /** Something in a bag changed in this message: a window described in it now is the same one again, not the answer to a request. */
  let changed = false;
  const change = (): void => {
    if (!changed) dispatcher.nextFrame(() => { changed = false; });
    changed = true;
  };
  dispatcher.on(op.ContainerOpen, (p) => {
    const event = protocol.containers.parseOpen(p);
    const field = event.field && !manager.get(event.containerId)?.field;
    manager.open(event, changed);
    if (field) opts.onField?.(event.containerId, event.containerItemId);
  });
  dispatcher.on(op.ContainerClose, (p) => {
    const id = protocol.containers.parseClose(p);
    if (!leftovers?.answered(id)) manager.close(id);
  });
  dispatcher.on(op.ContainerAddItem, (p) => {
    const { containerId, item } = protocol.containers.parseAddItem(p);
    change();
    arrived(item, undefined, containerId, null);
    manager.addItem(containerId, item);
  });
  dispatcher.on(op.ContainerUpdateItem, (p) => {
    const { containerId, slot, item } = protocol.containers.parseUpdateItem(p);
    change();
    arrived(item, manager.get(containerId)?.items[slot], containerId, null);
    manager.updateItem(containerId, slot, item);
  });
  dispatcher.on(op.ContainerRemoveItem, (p) => {
    const { containerId, slot } = protocol.containers.parseRemoveItem(p);
    change();
    manager.removeItem(containerId, slot);
  });

  return {
    manager, bags, move, find, hold, place, openMenu, take, up, close: requestClose, whenSent: moves.whenSent,
    get bodies() { return low; },
    use: moves.use, noteUse: moves.noteUse,
    followMoves,
    refused() { if (!moves.stop()) manager.refused(); }, // A move under way was sent first, so it is the one refused.
    closeLeftovers(keep = false, known = null) {
      leftovers?.stop();
      manager.recall(known);
      leftovers = closeLeftoverContainers(manager, id => send(protocol.containers.buildClose(id), false), () => {
        manager.recall(null);
        restore();
      }, keep ? new Set(known?.windows.keys()) : undefined);
    },
    leaveOut(ids) {
      if (ids.size === elsewhere.size && [...ids].every(id => elsewhere.has(id))) return;
      elsewhere = ids;
      drawPane();
    },
    redraw: drawPane, restore,
    closeAll() { for (const container of manager.list) requestClose(container.id); },
    destroy: () => {
      moves.stop();
      leftovers?.stop();
      emptied.forEach(clearTimeout);
      dispatcher.off(op.ContainerOpen);
      dispatcher.off(op.ContainerClose);
      dispatcher.off(op.ContainerAddItem);
      dispatcher.off(op.ContainerUpdateItem);
      dispatcher.off(op.ContainerRemoveItem);
      // The handle exposes `manager` — dropping the subscription keeps a
      // retained manager from pinning the destroyed pane's DOM.
      unsubscribe?.();
      stopKept?.();
      closeSheet();
      pane?.destroy();
      row?.destroy();
      manager.clear();
    },
  };
}
