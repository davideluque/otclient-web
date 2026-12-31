import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { WORN_GRID } from '../inventoryPane';
import { createCombatButtons } from '../combatButtons';
import type { CombatModesBindingHandle } from '../jamera/combatModesBinding';
import { containerCells, type ContainerManager, type OpenContainer } from '../containers';
import type { ThingRef } from '../jamera/interactions';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { ANY_SLOT, containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { hotkeyAction } from '../items/hotkeyItems';
import { itemAmount } from '../items/itemAmount';
import { helpsYou, itemTitle, wearSlot, type ItemKinds } from '../items/itemVerb';
import { fitGridRows, keepInView, keyBadge, padHas, showHints, stepAmount, updateFade, type Hint, type PadInputDetail, type PanelButton } from '../ui/gamePanel';
import type { DropAim } from './useWithAim';
import { buttonName, onFamilyChange } from './buttonNames';

/** What the screen needs from the game; the rules of what fits where stay with the server. */
export interface InventoryHost extends ItemKinds {
  client: GameClient;
  combatModes?: CombatModesBindingHandle | null;
  containers: ContainerManager;
  /** Worn items by wire slot (1 head … 10 ammo). */
  equipment: ReadonlyMap<number, Readonly<MapTileItem>>;
  subscribeEquipment(listener: () => void): () => void;
  player(): WirePosition;
  aimDrop?(drop: DropAim): (() => void) | void;
  renderThumb(itemId: number, count?: number): HTMLCanvasElement | null;
  capacity(): number | null;
  isStackable(itemId: number): boolean;
  /** Tiles from the player to the edges of the screen, for aiming. */
  visibleTiles?(): { left: number; right: number; top: number; bottom: number };
  useOnSelf(from: ThingRef): void;
  /** `done` runs when the item was used or put away. */
  armUseWith(from: ThingRef, done: () => void, valid?: () => boolean): void;
  /** Opened to choose what this player is offered. */
  offer?: { name: string; give(from: ThingRef): void };
  closed?(): void;
}

/** Where the cursor starts instead of in the backpack. `closes`: the window goes away with this screen. */
export interface StartAt { place: number; index: number; closes: boolean }

export interface InventoryScreen {
  readonly el: HTMLElement;
  update(now: number): void;
  close(): void;
}

const WORN_NAMES: Record<number, string> = {
  1: 'Head', 2: 'Necklace', 3: 'Backpack', 4: 'Body', 5: 'Right hand', 6: 'Left hand', 7: 'Legs', 8: 'Feet', 9: 'Ring', 10: 'Ammunition',
};
const WORN_COLUMNS = 3, CONTAINER_COLUMNS = 5;
/** The server opens a bag well within this, or not at all. */
const OPEN_MS = 5000;
/** Spot index of the row that leads to the outer bag; items sent there go into it. */
const UP = -1, UP_SLOT = 254;
/** How big each kind of backpack was when last seen, to draw its place before it opens. */
const capacities = new Map<number, number>();

type Place = 'worn' | 'combat' | number;
interface Spot { place: Place; index: number }
interface Found { ref: ThingRef; item: Readonly<MapTileItem> }
interface Carried extends Found { from: Spot; amount: number }

/** Equipment and fighting style beside the backpack and one other open bag. */
/** `again`: it was open when the connection was lost, with the windows that are open now. */
export function openInventoryScreen(host: InventoryHost, start?: StartAt, again = false): InventoryScreen {
  const { client, containers } = host;
  const protocol = client.getProtocol();
  const el = document.createElement('section');
  el.className = 'gp-panel inventory-screen';
  el.dataset.padInput = '';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Inventory');
  const make = (tag: string, className: string, parent: HTMLElement): HTMLElement => {
    const created = document.createElement(tag);
    created.className = className;
    parent.appendChild(created);
    return created;
  };
  const head = make('div', 'gp-head', el);
  make('h2', 'gp-title', head).textContent = host.offer ? 'Trade with ' + host.offer.name : 'Inventory';
  const capacity = make('span', 'gp-amount capacity', head);
  const shoulders = make('span', 'inv-shoulders', head);
  const body = make('div', 'inv-body', el);
  body.tabIndex = 0;
  body.dataset.gpList = '';
  const info = make('div', 'inv-info', body);
  const hints = make('p', 'gp-hints', el);
  const combat = host.combatModes && createCombatButtons(host.combatModes, true);
  combat?.buttons.forEach((button, index) => {
    button.tabIndex = -1;
    button.dataset.place = 'combat';
    button.dataset.index = String(index);
  });

  let closed = false;
  let sheet: ActionSheetHandle | null = null;
  let cursor: Spot = { place: 'worn', index: WORN_GRID.indexOf(PLAYER_BACKPACK_SLOT) };
  let carried: Carried | null = null;
  /** The chosen part of one stack, and which stack that is. */
  let amount = 0;
  let amountOf: Readonly<MapTileItem> | null = null;
  let held = 0;
  let stopDrop: (() => void) | void;
  let free: number | null = null;
  /** Windows this screen opened: they close with it. */
  const opened = new Set<number>();
  /** Windows of bags the player carries, not of a corpse or a depot. */
  const mine = new Set<number>();
  let pack: number | null = null;
  let wornPack = host.equipment.get(PLAYER_BACKPACK_SLOT);
  /** Waiting for the server to open these windows; the cursor follows a bag the player opened. */
  const opening = new Map<number, { follow: boolean; expires: number }>();
  /** Where a window's bag lies, when it was opened from another window here. */
  const inside = new Map<number, Spot & { place: number; bag: MapTileItem }>();
  const send = (packet: Parameters<GameClient['send']>[0]): boolean => {
    try { return client.send(packet) !== false; } catch { return false; }
  };
  /** Asks the server to close a window. From now on it counts as gone, here and for the next screen. */
  const closeWindow = (id: number): boolean => {
    if (!containers.isClosing(id) && !containers.hideKept(id)) {
      if (!send(protocol.containers.buildClose(id))) return false;
      containers.markClosing(id);
    }
    opened.delete(id);
    mine.delete(id);
    return true;
  };
  /** Asked for, not here yet. */
  const packComing = () => pack !== null && opening.has(pack) && !containers.get(pack);
  const outerOf = (id: number) => { const from = inside.get(id); return from && containers.get(from.place) ? from : undefined; };
  function windows(): number[] {
    const ids = containers.byAge.map(c => c.id).filter(id => id !== pack);
    return pack !== null && (packComing() || containers.get(pack) && !containers.isClosing(pack)) ? [pack, ...ids] : ids;
  }
  const hasUp = (place: Place) => typeof place === 'number' && (outerOf(place) !== undefined || containers.get(place)?.hasParent === true);
  function places(): Place[] {
    const all: Place[] = ['worn', ...windows().slice(0, 2)];
    if (combat && !carried) all.push('combat');
    return all;
  }
  const sizeOf = (place: Place): number => {
    if (place === 'combat') return combat?.buttons.length ?? 0;
    if (place === 'worn') return WORN_GRID.length;
    const container = containers.get(place);
    if (!container) return place === pack ? capacities.get(wornPack?.id ?? 0) ?? 20 : 0;
    return containerCells(container);
  };
  /** The item at a spot and how the server addresses it. */
  function itemAt({ place, index }: Spot): Found | null {
    if (place === 'combat') return null;
    if (place === 'worn') {
      const slot = WORN_GRID[index], item = host.equipment.get(slot);
      return item ? { item, ref: { position: inventorySlotPosition(slot), thingId: item.id, stackPos: slot } } : null;
    }
    const bag = containers.get(place);
    const item = bag && !containers.isClosing(place) && !containers.isReplaced(bag) ? bag.items[index] : undefined;
    return item ? { item, ref: { position: containerSlotPosition(place, index), thingId: item.id, stackPos: index } } : null;
  }
  /** The same thing, not just the same kind: a list that shifted puts another one in the slot. */
  function stillThere(spot: Spot, was: Found): boolean {
    const now = itemAt(spot);
    if (!now || now.item !== was.item) return false;
    const a = now.ref.position, b = was.ref.position;
    return a.x === b.x && a.y === b.y && a.z === b.z && now.ref.stackPos === was.ref.stackPos;
  }
  function chosen(found: Found): number {
    const max = countOf(found.item);
    if (found.item !== amountOf) { amountOf = found.item; amount = max; }
    return Math.min(amount, max);
  }
  const countOf = (item: Readonly<MapTileItem>) => itemAmount(item, host.isStackable);
  function destination(place: Exclude<Place, 'combat'>, index: number): WirePosition {
    if (place === 'worn') return inventorySlotPosition(WORN_GRID[index]);
    return containerSlotPosition(place, index === UP ? UP_SLOT : containers.get(place)?.field ? ANY_SLOT : index);
  }
  /** Arrows in the worn quiver, when that is what lies here. */
  function ammunition(spot: Spot): number | null {
    const kept = containers.kept;
    if (!kept || spot.place !== 'worn' || itemAt(spot)?.item.id !== kept.itemId) return null;
    return kept.items.reduce((sum, item) => sum + countOf(item), 0);
  }
  function describe(item: Readonly<MapTileItem>): string {
    const kept = containers.kept;
    return itemTitle(host, item.id, host.nameOf(item.id) ?? (kept?.itemId === item.id ? kept.name : null));
  }
  function placeName(place: Place): string {
    if (place === 'combat') return 'Fighting style';
    if (place === 'worn') return 'Equipment';
    const name = containers.get(place)?.name ?? 'backpack';
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  const outerName = (id: number) => { const from = outerOf(id); return from ? placeName(from.place) : 'the outer bag'; };
  /** Back to the bag this one lies in; false when it lies in none. */
  function goUp(): boolean {
    if (typeof cursor.place !== 'number' || !hasUp(cursor.place)) return false;
    const id = cursor.place, from = outerOf(id);
    if (!from) { if (send(protocol.containers.buildUp(id))) containers.awaitOther(id); return true; }
    closeWindow(id);
    const now = containers.get(from.place)!.items.indexOf(from.bag); // It may have shifted meanwhile.
    cursor = { place: from.place, index: now < 0 ? from.index : now };
    amountOf = null;
    render();
    return true;
  }

  /** The likeliest place for an item just picked up. */
  function suggest(from: Spot, item: Readonly<MapTileItem>): Spot {
    const slot = wearSlot(host, item.id, worn => host.equipment.has(worn));
    const fromQuiver = from.place === containers.kept?.id;
    if (typeof from.place === 'number' && mine.has(from.place) && !fromQuiver) {
      const worn = slot === null ? -1 : WORN_GRID.indexOf(slot);
      return worn >= 0 ? { place: 'worn', index: worn } : from;
    }
    const target = pack === null ? undefined : containers.get(pack);
    // Without a window that certainly is the backpack: the server puts it in the worn one.
    if (!target || from.place === target.id) return { place: 'worn', index: WORN_GRID.indexOf(PLAYER_BACKPACK_SLOT) };
    const pile = host.isStackable(item.id) ? target.items.findIndex(other => other.id === item.id && countOf(other) < 100) : -1;
    return { place: target.id, index: pile >= 0 ? pile : target.items.length < target.capacity ? target.items.length : 0 };
  }

  /** After a while the number of a window that never came is free for another one. */
  function forgetUnanswered(): void {
    for (const [id, { expires }] of opening) {
      if (expires >= performance.now()) continue;
      opening.delete(id); opened.delete(id); mine.delete(id);
      if (pack === id) pack = null;
    }
  }
  function openAt(spot: Spot, follow: boolean): void {
    const found = itemAt(spot);
    if (!found) return;
    forgetUnanswered();
    for (const [id, from] of inside) {
      if (from.bag === found.item && !containers.isClosing(id) && containers.get(id)) {
        moveTo({ place: id, index: 0 });
        return;
      }
    }
    if (follow && spot.place === 'worn' && WORN_GRID[spot.index] === PLAYER_BACKPACK_SLOT && pack !== null) {
      moveTo({ place: pack, index: 0 });
      return;
    }
    const kept = spot.place === 'worn' ? containers.showKept(found.item.id) : null;
    if (kept !== null) {
      opened.add(kept); mine.add(kept);
      if (!containers.get(kept)) opening.set(kept, { follow, expires: performance.now() + OPEN_MS });
      else if (follow) cursor = { place: kept, index: 0 };
      render();
      return;
    }
    const id = containers.nextFreeId(false, spot.place === 'worn', found.ref.position);
    if (id === null || containers.get(id)) return;
    if (!send(protocol.actions.buildUseItem(found.ref.position, found.ref.thingId, found.ref.stackPos, id))) return;
    opening.set(id, { follow, expires: performance.now() + OPEN_MS });
    opened.add(id);
    if (typeof spot.place === 'number') inside.set(id, { place: spot.place, index: spot.index, bag: found.item }); else inside.delete(id);
    if (spot.place === 'worn' && WORN_GRID[spot.index] === PLAYER_BACKPACK_SLOT) pack = id;
    if (spot.place === 'worn' || typeof spot.place === 'number' && mine.has(spot.place)) mine.add(id); else mine.delete(id);
  }

  function pickOrPut(): void {
    if (cursor.place === 'combat') return;
    if (!carried) {
      const found = itemAt(cursor);
      if (!found) return;
      const from = cursor;
      carried = { ...found, from, amount: chosen(found) };
      cursor = suggest(from, found.item);
      render();
      return;
    }
    if (typeof cursor.place === 'number') {
      const bag = containers.get(cursor.place);
      if (!bag || containers.isReplaced(bag)) return; // The destination is still on its way.
    }
    const { from, ref, amount: count } = carried;
    const still = stillThere(from, carried);
    carried = null;
    amountOf = null;
    const home = from.place === cursor.place && from.index === cursor.index;
    // The list can have shifted under a carried item: send nothing rather than something else.
    if (!home && still) move(ref, destination(cursor.place, cursor.index), count);
    cursor = from;
    render();
  }
  const onItself = (item: Readonly<MapTileItem>) => protocol.actions.useOnItself?.(item.id, countOf(item)) ?? null;
  const changeIt = ({ position, thingId, stackPos }: ThingRef): void =>
    { send(protocol.actions.buildUseItemWith(position, thingId, stackPos, position, thingId, stackPos)); };
  /** Cross still opens a bag, to look for something in it: the bag itself is offered in its menu. */
  const offers = (item: Readonly<MapTileItem>): boolean => !!host.offer && !host.isContainer(item.id);
  function give(ref: ThingRef): void {
    close();
    host.offer?.give(ref);
  }
  const targets = (item: Readonly<MapTileItem>) => !host.isContainer(item.id) && !onItself(item) && host.needsTarget(item.id);
  /** Not a rope or an attack rune. A thing without a known name may be a potion. */
  const goodForYou = (item: Readonly<MapTileItem>) => {
    const name = host.nameOf(item.id);
    return targets(item) && (name === null || helpsYou(name));
  };
  function move(ref: ThingRef, to: WirePosition, count: number): void {
    send(protocol.actions.buildMoveThing(ref.position, ref.thingId, ref.stackPos, to, count));
  }
  function use(): void {
    if (cursor.place === 'combat') { combat?.buttons[cursor.index].click(); return; }
    if (carried) { pickOrPut(); return; }
    if (cursor.index === UP) { goUp(); return; }
    const found = itemAt(cursor);
    if (!found) return;
    if (host.isContainer(found.item.id)) { openAt(cursor, true); return; }
    if (offers(found.item)) { give(found.ref); return; }
    const itself = onItself(found.item);
    if (itself) { if (itself.plain) changeIt(found.ref); return; }
    if (targets(found.item)) { useWith(cursor, found); return; }
    const slot = cursor.place === 'worn' ? PLAYER_BACKPACK_SLOT : wearSlot(host, found.item.id, worn => host.equipment.has(worn));
    if (slot !== null) { move(found.ref, inventorySlotPosition(slot), chosen(found)); return; }
    if (send(protocol.actions.buildUseItem(found.ref.position, found.ref.thingId, found.ref.stackPos, 0))) host.onItemUse?.(found.item.id);
  }
  function drop(aim: boolean): void {
    const spot = cursor, found = itemAt(spot);
    if (carried || !found) return;
    const count = chosen(found), { item, ref } = found;
    if (!aim) { move(ref, host.player(), count); return; }
    if (!host.aimDrop) return;
    // Keep the windows and the selection alive until the map gives them back.
    el.remove();
    document.documentElement.classList.remove('inventory-open');
    const name = describe(item).toLowerCase();
    stopDrop = host.aimDrop({
      thumb: host.renderThumb(item.id, host.isStackable(item.id) ? count : item.count), amount: count,
      label: 'Drop ' + (count > 1 ? count + ' ' + name + (name.endsWith('s') ? '' : 's') : name),
      done(tile) {
        stopDrop = undefined;
        if (closed) return;
        if (tile) {
          if (stillThere(spot, found)) move(ref, tile, count);
          close();
        } else {
          if (typeof spot.place === 'number') {
            const index = containers.get(spot.place)?.items.indexOf(item) ?? -1;
            if (index >= 0) cursor = { place: spot.place, index };
          }
          amountOf = item;
          amount = count;
          document.documentElement.classList.add('inventory-open');
          document.body.appendChild(el);
          render();
          body.focus();
        }
      },
    });
  }
  function useWith(spot: Spot, found: Found): void {
    // The item is addressed through its window: that has to stay open until it is used.
    const bag = typeof spot.place === 'number' && opened.delete(spot.place) ? spot.place : null;
    const window = bag === null ? undefined : containers.get(bag);
    close();
    host.armUseWith(found.ref, () => {
      if (bag !== null && containers.get(bag) === window) closeWindow(bag);
    }, () => stillThere(spot, found));
  }
  function more(): void {
    if (carried) return;
    const found = itemAt(cursor);
    const container = typeof cursor.place === 'number' ? containers.get(cursor.place) : undefined;
    const actions: ActionSheetAction[] = [];
    const last: ActionSheetAction[] = [];
    if (found) {
      const { ref, item } = found, spot = cursor;
      const still = (run: () => void) => () => { if (!closed && cursor === spot && stillThere(spot, found)) run(); };
      if (host.offer) actions.push({ label: 'Offer to ' + host.offer.name, onSelect: still(() => give(ref)) });
      const look = { label: 'Look', onSelect: still(() => send(protocol.actions.buildLookAt(ref.position, ref.thingId, ref.stackPos))) };
      const loot = host.lootAction?.(item.id);
      if (!loot) actions.push(look);
      const itself = onItself(item);
      if (itself?.label) actions.push({ label: itself.label, onSelect: still(() => changeIt(ref)) });
      if (!itself && !host.isContainer(item.id)) actions.push({ label: 'Use with…', onSelect: still(() => useWith(spot, found)) });
      const count = chosen(found), backpack = wornPack;
      const moveInto = (name: string, run: () => void) =>
        actions.push({ label: 'Move ' + (count > 1 ? count + ' ' : '') + 'to ' + name, onSelect: still(run) });
      if (backpack && spot.place !== pack && item !== backpack) moveInto('Backpack', () => {
        if (host.equipment.get(PLAYER_BACKPACK_SLOT) === backpack) move(ref, inventorySlotPosition(PLAYER_BACKPACK_SLOT), count);
      });
      for (const bag of containers.shown) {
        if (bag.field || bag.id === spot.place || bag.id === pack || inside.get(bag.id)?.bag === item) continue;
        moveInto(placeName(bag.id), () => {
          if (containers.shown.includes(bag) && !containers.isReplaced(bag)) move(ref, containerSlotPosition(bag.id, ANY_SLOT), count);
        });
      }
      actions.push({ label: 'Move', onSelect: still(pickOrPut) });
      const hotkey = hotkeyAction(item);
      if (hotkey) actions.push({ label: hotkey.label, onSelect: still(() => { close(); hotkey.onSelect(); }) });
      // A controller without L2 or R2 chooses how much of a pile here.
      const max = countOf(item);
      if (max > 1 && !hasTriggers()) {
        for (const [label, value] of [['Select 1', 1], ['Select half (' + (max >> 1) + ')', max >> 1], ['Select all (' + max + ')', max]] as const) {
          if (value !== count) actions.push({ label, onSelect: still(() => { amountOf = item; amount = value; drawInfo(); }) });
        }
      }
      if (loot) last.push({ label: loot.label, onSelect: still(loot.onSelect) }, look);
    }
    if (container && hasUp(container.id)) actions.push({ label: 'Back to ' + outerName(container.id), onSelect: goUp });
    if (container) actions.push({ label: 'Close ' + placeName(container.id), onSelect: () => {
      if (containers.get(container.id) === container) closeWindow(container.id);
    } });
    actions.push(...last);
    if (!actions.length) return;
    sheet = showActionSheet({ title: found ? describe(found.item) : placeName(cursor.place), actions, onClose: () => { sheet = null; if (!closed) body.focus(); } });
    sheet.el.querySelector('button')?.focus();
  }

  function moveTo(next: Spot): void {
    if (next.place === cursor.place && next.index === cursor.index) return;
    cursor = next;
    if (!carried) amountOf = null;
    render();
  }
  function jump(by: 1 | -1): void {
    const all = places();
    const place = all[(all.indexOf(cursor.place) + by + all.length) % all.length];
    moveTo({ place, index: firstIn(place) });
  }
  function firstIn(place: Place): number {
    return place === 'worn' ? WORN_GRID.indexOf(1) : 0;
  }
  const gap = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, a1 - b2, b1 - a2);
  /** The nearest slot in a direction, across the sections as they stand on screen. */
  function step(dx: number, dy: number): void {
    const cells = [...body.querySelectorAll<HTMLElement>(carried ? '.inv-cell' : '.inv-cell,.combat-buttons button')];
    const here = cells.find(cell => cell.classList.contains('selected'));
    if (!here) return;
    const origin = here.getBoundingClientRect();
    let best: HTMLElement | null = null, cost = Infinity;
    for (const cell of cells) {
      const rect = cell.getBoundingClientRect();
      const along = (rect.left - origin.left) * dx + (rect.top - origin.top) * dy;
      // The row that leads out of a bag is as wide as the grid: only a gap counts as sideways.
      const across = Math.abs(dy) * gap(rect.left, rect.right, origin.left, origin.right)
        + Math.abs(dx) * gap(rect.top, rect.bottom, origin.top, origin.bottom);
      if (along < 1) continue;
      const total = along + across * 3;
      if (total < cost) { cost = total; best = cell; }
    }
    if (best) moveTo({ place: readPlace(best.dataset.place ?? 'worn'), index: Number(best.dataset.index) });
  }
  const readPlace = (value: string): Place => value === 'worn' || value === 'combat' ? value : Number(value);

  /** Both buttons that change an amount: with one alone it could only go one way. */
  const hasTriggers = (): boolean => padHas('l2') && padHas('r2');

  function changeAmount(by: 1 | -1, repeat: boolean): void {
    held = repeat ? held + 1 : 0;
    const found = itemAt(cursor);
    const max = carried ? countOf(carried.item) : found ? countOf(found.item) : 0;
    if (max < 2) return;
    if (carried) { carried.amount = stepAmount(carried.amount, by, max, held); render(); return; }
    amount = stepAmount(chosen(found!), by, max, held);
    drawInfo();
  }

  /** A delayed tap or hold belongs to the item where that button went down. */
  const pressed = new Map<string, () => boolean>();
  el.addEventListener('pad-press', event => {
    const spot = cursor, was = itemAt(spot), hand = carried, count = hand?.amount ?? amount;
    pressed.set((event as CustomEvent<string>).detail || 'cross', () =>
      cursor === spot && carried === hand && count === (carried?.amount ?? amount) && (was ? stillThere(spot, was) : !itemAt(spot)));
  });
  hints.addEventListener('pointerdown', () => pressed.clear());
  function onPressed(button: string, run: () => void): void {
    const valid = pressed.get(button);
    pressed.delete(button);
    if (!valid || valid()) run();
  }

  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    event.preventDefault();
    if (closed || !el.isConnected) return;
    switch (input) {
      case 'up': step(0, -1); break;
      case 'down': step(0, 1); break;
      case 'left': step(-1, 0); break;
      case 'right': step(1, 0); break;
      case 'l1': jump(-1); break;
      case 'r1': jump(1); break;
      case 'l2': changeAmount(-1, repeat); break;
      case 'r2': changeAmount(1, repeat); break;
      case 'activate': if (!repeat) onPressed('cross', use); break;
      case 'hold-cross': if (!repeat && !carried) onPressed('cross', () => {
        const found = itemAt(cursor);
        if (found && !host.offer && goodForYou(found.item)) host.useOnSelf(found.ref);
      }); break;
      case 'square': case 'hold-square': if (!repeat) onPressed('square', () => drop(input === 'hold-square')); break;
      case 'triangle': more(); break;
      case 'hold-circle': close(); break;
      case 'back':
        if (carried) { cursor = carried.from; carried = null; render(); } else if (!goUp()) {
          // A body or bag on the floor closes with the screen, so that the next one can be opened at once.
          if (typeof cursor.place === 'number' && containers.get(cursor.place)?.onFloor?.deep === 0) opened.add(cursor.place);
          close();
        }
    }
  });

  // A TV can send Enter for a controller press; a keyboard works like the pad.
  body.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowUp': step(0, -1); break;
      case 'ArrowDown': step(0, 1); break;
      case 'ArrowLeft': step(-1, 0); break;
      case 'ArrowRight': step(1, 0); break;
      case 'Enter': if (!event.repeat) use(); break;
      case ' ': if (!event.repeat) pickOrPut(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  function cell(spot: Spot): HTMLElement {
    const box = document.createElement('div');
    box.className = 'inv-cell';
    if (spot.place === 'worn' && !WORN_GRID[spot.index]) { box.className = 'inv-gap'; return box; }
    box.dataset.place = String(spot.place);
    box.dataset.index = String(spot.index);
    const isCursor = spot.place === cursor.place && spot.index === cursor.index;
    box.classList.toggle('selected', isCursor);
    box.addEventListener('click', () => {
      if (spot.index === UP && !carried) { cursor = spot; goUp(); }
      else if (isCursor || carried) { cursor = spot; pickOrPut(); }
      else moveTo(spot);
    });
    if (spot.index === UP) {
      box.classList.add('inv-up');
      box.textContent = '‹ ' + outerName(spot.place as number);
      if (isCursor && carried) picture(box, carried.item, carried.amount, false, 'carried');
      return box;
    }
    const lifted = carried && carried.from.place === spot.place && carried.from.index === spot.index;
    const found = itemAt(spot);
    if (found) picture(box, found.item, lifted ? countOf(found.item) - (carried?.amount ?? 0) : ammunition(spot) ?? countOf(found.item), !!lifted);
    if (isCursor && carried) picture(box, carried.item, carried.amount, false, 'carried');
    return box;
  }
  function picture(box: HTMLElement, item: Readonly<MapTileItem>, count: number, lifted: boolean, extra = ''): void {
    const holder = make('span', 'inv-item ' + extra + (lifted && count < 1 ? ' lifted' : ''), box);
    const thumb = host.renderThumb(item.id, item.count);
    if (thumb) holder.appendChild(thumb); else holder.textContent = '#' + item.id;
    if (count > 1) make('b', '', holder).textContent = String(count);
  }
  function section(place: 'worn' | number): void {
    const box = make('section', 'inv-section', body);
    const title = make('div', 'gp-tabs', box);
    const tab = make('button', 'inv-name', title);
    tab.tabIndex = -1;
    tab.textContent = placeName(place);
    tab.setAttribute('aria-pressed', String(place === cursor.place));
    tab.addEventListener('click', () => { moveTo({ place, index: firstIn(place) }); body.focus(); });
    const container: OpenContainer | undefined = typeof place === 'number' ? containers.get(place) : undefined;
    if (container && !container.field) make('span', 'inv-count', title).textContent = container.items.length + ' / ' + container.capacity;
    const grid = make('div', 'inv-grid gp-list', box);
    grid.dataset.section = String(place);
    grid.addEventListener('scroll', () => updateFade(grid), { passive: true });
    grid.style.gridTemplateColumns = 'repeat(' + (place === 'worn' ? WORN_COLUMNS : CONTAINER_COLUMNS) + ', auto)';
    for (let index = hasUp(place) ? UP : 0; index < sizeOf(place); index++) grid.appendChild(cell({ place, index }));
  }

  function render(): void {
    if (closed) return;
    const all = places();
    if (!all.includes(cursor.place)) cursor = { place: 'worn', index: WORN_GRID.indexOf(PLAYER_BACKPACK_SLOT) };
    if (carried && !all.includes(carried.from.place)) carried = null;
    cursor.index = Math.max(hasUp(cursor.place) ? UP : 0, Math.min(cursor.index, sizeOf(cursor.place) - 1));
    const openPackWindow = pack === null ? undefined : containers.get(pack);
    if (openPackWindow) capacities.set(openPackWindow.itemId, openPackWindow.capacity);
    shoulders.replaceChildren(keyBadge(buttonName('l1')), ' Section ', keyBadge(buttonName('r1')));
    const scrolled = new Map([...body.querySelectorAll<HTMLElement>('.inv-grid')].map(grid => [grid.dataset.section, grid.scrollTop]));
    body.replaceChildren();
    for (const place of all) if (place !== 'combat') section(place);
    if (combat) {
      const row = make('div', 'inv-style', body);
      make('div', '', row).textContent = placeName('combat');
      row.appendChild(combat.el);
      if (combat.summary) row.appendChild(combat.summary);
      combat.buttons.forEach((button, index) => button.classList.toggle('selected', cursor.place === 'combat' && cursor.index === index));
    }
    body.appendChild(info);
    free = host.capacity();
    capacity.hidden = free === null;
    const strong = document.createElement('b');
    strong.textContent = free + ' oz';
    capacity.replaceChildren('Capacity ', strong);
    drawInfo();
    for (const grid of body.querySelectorAll<HTMLElement>('.inv-grid')) {
      fitGridRows(grid);
      grid.scrollTop = scrolled.get(grid.dataset.section) ?? 0;
      const chosen = grid.querySelector<HTMLElement>('.selected');
      const list = grid.getBoundingClientRect(), at = chosen?.getBoundingClientRect();
      if (chosen && at && (at.top < list.top - 1 || at.bottom > list.bottom + 1)) keepInView(grid, chosen);
      else updateFade(grid);
    }
  }

  function drawInfo(): void {
    info.replaceChildren();
    const found = itemAt(cursor);
    const subject = carried?.item ?? found?.item;
    const art = make('div', 'inv-art', info);
    const words = make('div', 'inv-words', info);
    const label = make('div', 'inv-label', words);
    const detail = make('div', '', words);
    if (cursor.place === 'combat' && combat) {
      const button = combat.buttons[cursor.index];
      art.appendChild(button.firstElementChild!.cloneNode(true));
      const [name, hint] = button.title.split('. ');
      label.textContent = name;
      detail.textContent = hint;
      el.dataset.padHolds = '';
      showHints(hints, buttonName, [[['cross'], 'Choose'], [['circle'], 'Close']]);
      return;
    }
    if (subject) {
      picture(art, subject, 1, false);
      label.textContent = carried ? 'Moving ' + describe(subject).toLowerCase() : describe(subject);
      const left = ammunition(carried?.from ?? cursor), max = countOf(subject);
      if (left !== null) detail.textContent = (left || 'Nothing') + ' inside';
      if (max > 1) {
        detail.textContent = max + ' in this pile';
        const stepper = make('div', 'gp-stepper inv-amount', info);
        const count = carried ? carried.amount : chosen(found!);
        if (hasTriggers()) stepper.append(keyBadge(buttonName('l2')));
        const value = make('div', '', stepper);
        make('output', '', value).textContent = count + ' / ' + max;
        make('div', 'inv-level', value).style.setProperty('--amount', 100 * count / max + '%');
        if (hasTriggers()) stepper.append(keyBadge(buttonName('r2')));
      }
    } else if (cursor.index === UP) label.textContent = 'Back to ' + outerName(cursor.place as number);
    else label.textContent = cursor.place === 'worn' ? WORN_NAMES[WORN_GRID[cursor.index]] + ': empty' : 'Empty';

    const line: Hint[] = [];
    const holds: PanelButton[] = [];
    const add = (button: PanelButton, text: string, hold?: string) => {
      line.push([[button], text, hold]);
      if (hold) holds.push(button);
    };
    if (carried) {
      const home = carried.from.place === cursor.place && carried.from.index === cursor.index;
      const bag = found && host.isContainer(found.item.id) && !(typeof cursor.place === 'number' && containers.get(cursor.place)?.field);
      add('cross', home ? 'Put back' : cursor.index === UP ? 'Put in ' + outerName(cursor.place as number) : bag ? 'Put inside' : cursor.place === 'worn' ? 'Wear' : 'Put here');
      add('circle', 'Cancel', 'Close');
    } else {
      if (found) {
        const { item } = found, count = chosen(found), itself = onItself(item);
        if (offers(item)) add('cross', 'Offer');
        else if (host.isContainer(item.id)) add('cross', 'Open');
        else if (!itself || itself.plain) add('cross', 'Use', goodForYou(item) ? 'on yourself' : undefined);
        add('square', count > 1 ? 'Drop ' + count : 'Drop', 'choose the place');
      }
      if (cursor.index === UP) add('cross', 'Open');
      if (found || typeof cursor.place === 'number') add('triangle', 'More');
      if (hasUp(cursor.place)) add('circle', 'Back to ' + outerName(cursor.place as number), 'Close'); else add('circle', 'Close');
    }
    el.dataset.padHolds = holds.join(' ');
    el.dataset.padHoldWord = 'On yourself';
    showHints(hints, buttonName, line);
  }

  function windowsChanged(): void {
    forgetUnanswered();
    for (const [id, { follow }] of opening) {
      if (!containers.get(id)) continue;
      opening.delete(id);
      if (follow) cursor = { place: id, index: 0 };
    }
    for (const { id, field } of containers.shown) if (field) {
      mine.delete(id);
      inside.delete(id);
      if (pack === id) pack = null;
    }
    for (const [id, from] of inside) if (!containers.get(from.place) || containers.isClosing(from.place) || !containers.get(id) && !opening.has(id)) inside.delete(id);
    if (pack !== null && (containers.isClosing(pack) || !containers.get(pack) && !opening.has(pack))) pack = null;
    for (const id of opened) if (!containers.get(id) && !opening.has(id)) { opened.delete(id); mine.delete(id); }
    const ids = windows();
    if (ids.length > 2 && closeWindow(ids[pack === null ? 0 : 1])) return; // Closing notifies us again.
    render();
  }
  function close(): void {
    if (closed) return;
    closed = true;
    if (stopDrop) stopDrop();
    size?.disconnect();
    stopContainers(); stopKept(); stopWorn(); stopNames();
    stopModes?.(); combat?.destroy();
    sheet?.close();
    el.remove();
    document.documentElement.classList.remove('inventory-open');
    const shut = () => {
      for (const id of opened) {
        // An answer that never came: by now the window can be somebody else's.
        const asked = opening.get(id);
        if (asked && asked.expires < performance.now()) { opened.delete(id); opening.delete(id); }
        else if (containers.get(id)) { opened.delete(id); opening.delete(id); closeWindow(id); }
      }
    };
    shut();
    // A bag asked for a moment ago still arrives: it closes then.
    if (opening.size) {
      const stop = containers.subscribe(shut);
      setTimeout(stop, OPEN_MS);
    }
    host.closed?.();
  }

  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(render) : null;
  size?.observe(body);
  const stopContainers = containers.subscribe(windowsChanged);
  const stopKept = containers.subscribeKept(render); // The arrows in the quiver.
  const stopWorn = host.subscribeEquipment(() => {
    // Another backpack, or none: the open window is no longer where loot goes.
    const now = host.equipment.get(PLAYER_BACKPACK_SLOT);
    if (now !== wornPack) { wornPack = now; if (pack !== null) mine.delete(pack); pack = null; }
    render();
  });
  const stopNames = onFamilyChange(render);
  const stopModes = host.combatModes?.subscribe(() => { if (cursor.place === 'combat') drawInfo(); });
  document.documentElement.classList.add('inventory-open');
  document.body.appendChild(el);
  // The backpack is what this screen is for. Using a backpack that is open closes it (#800), so an
  // open one is found without asking the server: the window that was opened from the worn backpack,
  // or else a bag of its kind that nobody here opened. Between two equal bags a wrong guess is
  // better than closing one. Only with neither is the worn backpack used.
  if (wornPack) {
    const { id } = wornPack;
    // A window that the last screen is still closing is not open: the server closes it first, then opens this one.
    const same = containers.shown.filter(c => c.itemId === id && !c.hasParent);
    const openAlready = same.find(c => c.fromWornSlot) ?? same.find(c => c.fromWornSlot === undefined);
    if (openAlready) {
      pack = openAlready.id; // The player had it open: it stays open afterwards.
      mine.add(pack);
    } else openAt(cursor, false);
    if (pack !== null) cursor = { place: pack, index: 0 };
  }
  if (again) for (const { id, onFloor, field } of containers.shown) {
    opened.add(id);
    if (!field && !onFloor) mine.add(id);
  }
  if (start && windows().includes(start.place)) {
    cursor = { place: start.place, index: start.index };
    if (start.closes) opened.add(start.place);
  }
  windowsChanged();
  body.focus();

  return {
    el,
    update() {
      if (closed) return;
      const waiting = opening.size;
      if (waiting) forgetUnanswered();
      if (opening.size !== waiting || free !== host.capacity()) render();
    },
    close,
  };
}
