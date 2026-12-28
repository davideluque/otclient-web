import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { createCombatButtons } from '../combatButtons';
import type { CombatModesBindingHandle } from '../jamera/combatModesBinding';
import type { ContainerManager, OpenContainer } from '../containers';
import type { ThingRef } from '../jamera/interactions';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { hotkeyAction } from '../items/hotkeyItems';
import { itemAmount } from '../items/itemAmount';
import { helpsYou, itemTitle, itemUses, tapVerb, wearSlot, type ItemKinds } from '../items/itemVerb';
import { keepInView, keyBadge, padHas, showHints, stepAmount, updateFade, type Hint, type PadInputDetail, type PanelButton } from '../ui/gamePanel';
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
  /** The item on top of a tile next to the player that can be picked up, or null. */
  floorItem(position: WirePosition): (ThingRef & { item: Readonly<MapTileItem> }) | null;
  renderThumb(itemId: number, count?: number): HTMLCanvasElement | null;
  capacity(): number | null;
  isStackable(itemId: number): boolean;
  /** Tiles from the player to the edges of the screen, for aiming. */
  visibleTiles?(): { left: number; right: number; top: number; bottom: number };
  useOnSelf(from: ThingRef): void;
  /** `done` runs when the item was used or put away. */
  armUseWith(from: ThingRef, done: () => void): void;
  /** Opened to choose what this player is offered. */
  offer?: { name: string; give(from: ThingRef): void };
  closed?(): void;
}

/** Where the cursor starts instead of in the backpack. `closes`: the window goes away with this screen. */
export interface StartAt { place: number; index: number; closes: boolean }

export interface InventoryScreen {
  readonly el: HTMLElement;
  /** Once per frame: follows what lies on the floor. */
  update(now: number): void;
  close(): void;
}

/** The equipment cross, row by row; 0 is a gap. */
const WORN_GRID = [2, 1, 3, 6, 4, 5, 9, 7, 10, 0, 8, 0];
const WORN_NAMES: Record<number, string> = {
  1: 'Head', 2: 'Necklace', 3: 'Backpack', 4: 'Body', 5: 'Right hand', 6: 'Left hand', 7: 'Legs', 8: 'Feet', 9: 'Ring', 10: 'Ammunition',
};
const FLOOR_COLUMNS = 3, WORN_COLUMNS = 3, CONTAINER_COLUMNS = 5;
/** As many open containers as fit beside the equipment. */
const SHOWN = 3;
const FLOOR_MS = 200;
/** The server opens a bag well within this, or not at all. */
const OPEN_MS = 5000;
/** Spot index of the row that leads to the outer bag; items sent there go into it. */
const UP = -1, UP_SLOT = 254;
/** How big each kind of backpack was when last seen, to draw its place before it opens. */
const capacities = new Map<number, number>();

/** The combat buttons have their own row below the floor, outside the item grid. */
type Place = 'worn' | 'floor' | 'combat' | number;
interface Spot { place: Place; index: number }
interface Carried { from: Spot; ref: ThingRef; item: Readonly<MapTileItem>; amount: number }

/**
 * Everything the player wears, carries and stands next to, on one screen
 * (#749, #464). Holding ✕ picks an item up; that moves the cursor to the
 * likeliest place for it, so one more ✕ wears it, takes it off or loots it. Afterwards the cursor is back where
 * the item came from, ready for the next one.
 *
 * Every part has its place from the first frame (#800): the backpack's before
 * the server answers, and a bag inside a bag opens in the place of the outer one.
 */
export function openInventoryScreen(host: InventoryHost, start?: StartAt): InventoryScreen {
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
  const tabs = make('div', 'gp-tabs', el);
  const body = make('div', 'inv-body', el);
  body.tabIndex = 0;
  body.dataset.gpList = '';
  const info = make('div', 'inv-info', el);
  const hints = make('p', 'gp-hints', el);
  const combat = host.combatModes && createCombatButtons(host.combatModes);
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
  let floorAt = 0;
  let floorSeen = '';
  let tallest = 0;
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
  /** Windows left for the outer one, until the server confirms. */
  const leaving = new Set<number>();

  const send = (packet: Parameters<GameClient['send']>[0]): boolean => {
    try { return client.send(packet) !== false; } catch { return false; }
  };
  /** Asks the server to close a window. From now on it counts as gone, here and for the next screen. */
  const closeWindow = (id: number): boolean => {
    if (containers.hideKept(id)) return true;
    if (!send(protocol.containers.buildClose(id))) return false;
    containers.markClosing(id);
    return true;
  };
  /** Asked for, not here yet. */
  const packComing = () => pack !== null && opening.has(pack) && !containers.get(pack);
  const outerOf = (id: number) => { const from = inside.get(id); return from && containers.get(from.place) ? from : undefined; };
  /** The window to show for an outer one: the innermost bag opened from it. */
  function innermost(id: number): number {
    for (const [inner, from] of inside) if (from.place === id && containers.get(inner) && !leaving.has(inner)) return innermost(inner);
    return id;
  }
  function windows(): number[] {
    const open = containers.shown.map(c => c.id).filter(id => id !== pack && !outerOf(id)).map(innermost);
    // The backpack is always first, on its way or open.
    return pack !== null && (packComing() || containers.get(pack)) ? [innermost(pack), ...open] : open;
  }
  const hasUp = (place: Place) => typeof place === 'number' && (outerOf(place) !== undefined || containers.get(place)?.hasParent === true);
  const places = (): Place[] => ['worn', 'floor', ...windows()];
  const currentTab = () => cursor.place === 'combat' ? 'floor' : cursor.place;
  const columnsOf = (place: Place) => place === 'worn' ? WORN_COLUMNS : place === 'floor' ? FLOOR_COLUMNS : CONTAINER_COLUMNS;
  const sizeOf = (place: Place): number => {
    if (place === 'combat') return 2;
    if (place === 'worn') return WORN_GRID.length;
    if (place === 'floor') return 9;
    const container = containers.get(place);
    if (!container) return place === pack ? capacities.get(wornPack?.id ?? 0) ?? 20 : 0;
    return Math.max(container.capacity, container.items.length);
  };
  function floorPosition(index: number): WirePosition {
    const self = host.player();
    return { x: self.x + index % 3 - 1, y: self.y + Math.floor(index / 3) - 1, z: self.z };
  }
  /** The item at a spot and how the server addresses it. */
  function itemAt({ place, index }: Spot): { ref: ThingRef; item: Readonly<MapTileItem> } | null {
    if (place === 'combat') return null;
    if (place === 'worn') {
      const slot = WORN_GRID[index], item = host.equipment.get(slot);
      return item ? { item, ref: { position: inventorySlotPosition(slot), thingId: item.id, stackPos: slot } } : null;
    }
    if (place === 'floor') {
      const thing = host.floorItem(floorPosition(index));
      return thing && { ref: { position: thing.position, thingId: thing.thingId, stackPos: thing.stackPos }, item: thing.item };
    }
    const item = containers.get(place)?.items[index];
    return item ? { item, ref: { position: containerSlotPosition(place, index), thingId: item.id, stackPos: index } } : null;
  }
  /** The same thing, not just the same kind: a list that shifted puts another one in the slot. */
  function stillThere(spot: Spot, was: { ref: ThingRef; item: Readonly<MapTileItem> }): boolean {
    const now = itemAt(spot);
    if (!now || now.item !== was.item) return false;
    const a = now.ref.position, b = was.ref.position;
    return a.x === b.x && a.y === b.y && a.z === b.z && now.ref.stackPos === was.ref.stackPos;
  }
  function chosen(found: { ref: ThingRef; item: Readonly<MapTileItem> }): number {
    const max = countOf(found.item);
    if (found.item !== amountOf) { amountOf = found.item; amount = max; }
    return Math.min(amount, max);
  }
  const countOf = (item: Readonly<MapTileItem>) => itemAmount(item, host.isStackable);
  function destination(place: Exclude<Place, 'combat'>, index: number): WirePosition {
    if (place === 'worn') return inventorySlotPosition(WORN_GRID[index]);
    return place === 'floor' ? floorPosition(index) : containerSlotPosition(place, index === UP ? UP_SLOT : index);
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
    if (place === 'combat') return 'Combat';
    if (place === 'worn') return 'Equipment';
    if (place === 'floor') return 'Floor';
    const name = containers.get(place)?.name ?? 'backpack';
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  const outerName = (id: number) => { const from = outerOf(id); return from ? placeName(from.place) : 'the outer bag'; };
  /** Back to the bag this one lies in; false when it lies in none. */
  function goUp(): boolean {
    if (typeof cursor.place !== 'number' || !hasUp(cursor.place)) return false;
    const id = cursor.place, from = outerOf(id);
    if (!from) { if (send(protocol.containers.buildUp(id))) containers.awaitOther(id); return true; }
    leaving.add(id);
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
    const target = pack === null ? undefined : containers.get(innermost(pack));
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
  function openAt(spot: Spot, follow: boolean): boolean {
    const found = itemAt(spot);
    if (!found) return false;
    forgetUnanswered();
    const kept = spot.place === 'worn' ? containers.showKept(found.item.id) : null;
    if (kept !== null) {
      opened.add(kept); mine.add(kept);
      if (!containers.get(kept)) opening.set(kept, { follow, expires: performance.now() + OPEN_MS });
      else if (follow) cursor = { place: kept, index: 0 };
      render();
      return true;
    }
    const id = containers.nextFreeId(false, spot.place === 'worn', found.ref.position);
    if (id === null || containers.get(id)) return false;
    if (!send(protocol.actions.buildUseItem(found.ref.position, found.ref.thingId, found.ref.stackPos, id))) return false;
    opening.set(id, { follow, expires: performance.now() + OPEN_MS });
    opened.add(id);
    leaving.delete(id);
    if (typeof spot.place === 'number') inside.set(id, { place: spot.place, index: spot.index, bag: found.item }); else inside.delete(id);
    if (spot.place === 'worn' || typeof spot.place === 'number' && mine.has(spot.place)) mine.add(id); else mine.delete(id);
    return true;
  }

  function pickOrPut(): void {
    if (cursor.place === 'combat') return;
    if (!carried) {
      const found = itemAt(cursor);
      if (!found) return;
      const from = cursor;
      carried = { from, ref: found.ref, item: found.item, amount: chosen(found) };
      cursor = suggest(from, found.item);
      render();
      return;
    }
    if (typeof cursor.place === 'number' && !containers.get(cursor.place)) return; // The backpack is still on its way: keep holding.
    const { from, ref, amount: count } = carried;
    const still = stillThere(from, carried);
    carried = null;
    amountOf = null;
    const home = from.place === cursor.place && from.index === cursor.index;
    // The list can have shifted under a carried item: send nothing rather than something else.
    if (!home && still) {
      send(protocol.actions.buildMoveThing(ref.position, ref.thingId, ref.stackPos, destination(cursor.place, cursor.index), count));
      if (from.place === 'floor' && cursor.place !== 'floor') containers.tookOffFloor(ref.thingId, ref.position);
    }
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
  /** What a tap on cross does with this item, or null for nothing. */
  function crossVerb(item: Readonly<MapTileItem>): string | null {
    if (offers(item)) return 'Offer';
    const itself = onItself(item);
    return itself ? itself.plain ? itself.label : null : tapVerb(host, item.id);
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
    if (host.needsTarget(found.item.id)) {
      if (helpsYou(host.nameOf(found.item.id))) host.useOnSelf(found.ref); else useWith(cursor, found.ref);
      return;
    }
    if (tapVerb(host, found.item.id) && send(protocol.actions.buildUseItem(found.ref.position, found.ref.thingId, found.ref.stackPos, 0))) {
      host.onItemUse?.(found.item.id);
    }
  }
  /** Square: the crosshair, also for what cross would use on you. */
  function aim(): void {
    const found = carried ? null : itemAt(cursor);
    if (found && host.needsTarget(found.item.id) && !onItself(found.item)) useWith(cursor, found.ref);
  }
  function useWith(spot: Spot, ref: ThingRef): void {
    // The item is addressed through its window: that has to stay open until it is used.
    const bag = typeof spot.place === 'number' && opened.delete(spot.place) ? spot.place : null;
    const window = bag === null ? undefined : containers.get(bag);
    close();
    host.armUseWith(ref, () => {
      if (bag !== null && containers.get(bag) === window) closeWindow(bag);
    });
  }
  function more(): void {
    if (carried) return;
    const found = itemAt(cursor);
    const container = typeof cursor.place === 'number' ? containers.get(cursor.place) : undefined;
    const actions: ActionSheetAction[] = [];
    if (found) {
      const { ref, item } = found, spot = cursor;
      const still = (run: () => void) => () => { if (stillThere(spot, found)) run(); };
      if (host.offer) actions.push({ label: 'Offer to ' + host.offer.name, onSelect: still(() => give(ref)) });
      actions.push({ label: 'Look', onSelect: still(() => send(protocol.actions.buildLookAt(ref.position, ref.thingId, ref.stackPos))) });
      const run = { use, itself: () => changeIt(ref), self: () => host.useOnSelf(ref), with: () => useWith(spot, ref) };
      for (const { label, how } of itemUses(host, item.id, onItself(item), spot.place !== 'floor')) actions.push({ label, onSelect: still(run[how]) });
      const hotkey = spot.place !== 'floor' && hotkeyAction(item);
      if (hotkey) actions.push({ label: hotkey.label, onSelect: still(() => { close(); hotkey.onSelect(); }) });
      actions.push({ label: 'Move', onSelect: still(pickOrPut) });
      // A controller without L2 or R2 chooses how much of a pile here.
      const max = countOf(item), now = chosen(found);
      if (max > 1 && !hasTriggers()) {
        for (const [label, count] of [['Select 1', 1], ['Select half (' + (max >> 1) + ')', max >> 1], ['Select all (' + max + ')', max]] as const) {
          if (count !== now) actions.push({ label, onSelect: still(() => { amountOf = item; amount = count; drawInfo(); }) });
        }
      }
      if (spot.place !== 'floor') {
        const count = chosen(found);
        actions.push({ label: count > 1 ? 'Drop ' + count : 'Drop',
          onSelect: still(() => send(protocol.actions.buildMoveThing(ref.position, ref.thingId, ref.stackPos, host.player(), count))) });
      }
    }
    if (container && hasUp(container.id)) actions.push({ label: 'Back to ' + outerName(container.id), onSelect: goUp });
    if (container) actions.push({ label: 'Close ' + placeName(container.id), onSelect: () => closeWindow(container.id) });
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
    const place = all[(all.indexOf(currentTab()) + by + all.length) % all.length];
    moveTo({ place, index: firstIn(place) });
  }
  function firstIn(place: Place): number {
    if (place === 'floor') {
      for (let i = 0; i < 9; i++) if (itemAt({ place, index: i })) return i;
      return 4;
    }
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
  const readPlace = (value: string): Place => value === 'worn' || value === 'floor' || value === 'combat' ? value : Number(value);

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

  /** What cross went down on. Its tap and its hold come later: new loot may have moved another item there by then. */
  let pressed: ReturnType<typeof itemAt> = null;
  el.addEventListener('pad-press', () => { pressed = carried ? null : itemAt(cursor); });
  hints.addEventListener('pointerdown', () => { pressed = null; }); // A click on a hint is a press of its own.
  function onPressed(run: () => void): void {
    const was = pressed;
    pressed = null;
    if (!was || stillThere(cursor, was)) run();
  }

  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    event.preventDefault();
    switch (input) {
      case 'up': step(0, -1); break;
      case 'down': step(0, 1); break;
      case 'left': step(-1, 0); break;
      case 'right': step(1, 0); break;
      case 'l1': jump(-1); break;
      case 'r1': jump(1); break;
      case 'l2': changeAmount(-1, repeat); break;
      case 'r2': changeAmount(1, repeat); break;
      case 'activate': if (!repeat) onPressed(use); break;
      case 'hold-cross': if (!carried) onPressed(pickOrPut); break;
      case 'square': if (!repeat) aim(); break;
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
    if (spot.place === 'floor' && spot.index === 4) box.classList.add('here');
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
  function section(place: Place, parent: HTMLElement): void {
    const box = make('section', 'inv-section', parent);
    const title = make('h3', '', box);
    const name = make('span', 'inv-name', title);
    if (typeof place === 'number' && outerOf(place)) make('span', 'inv-path', name).textContent = outerName(place) + ' › ';
    name.append(placeName(place));
    const container: OpenContainer | undefined = typeof place === 'number' ? containers.get(place) : undefined;
    if (container) make('span', 'inv-count', title).textContent = container.items.length + ' of ' + container.capacity;
    const grid = make('div', 'inv-grid gp-list', box);
    grid.style.gridTemplateColumns = 'repeat(' + columnsOf(place) + ', auto)';
    for (let index = hasUp(place) ? UP : 0; index < sizeOf(place); index++) grid.appendChild(cell({ place, index }));
    if (place === 'floor' && combat) {
      box.appendChild(combat.el);
      combat.buttons.forEach((button, index) => button.classList.toggle('selected', cursor.place === 'combat' && cursor.index === index));
    }
  }

  function render(): void {
    if (closed) return;
    const all = places();
    if (!all.includes(currentTab())) cursor = { place: 'worn', index: WORN_GRID.indexOf(PLAYER_BACKPACK_SLOT) };
    if (carried && !all.includes(carried.from.place)) carried = null;
    cursor.index = Math.max(hasUp(cursor.place) ? UP : 0, Math.min(cursor.index, sizeOf(cursor.place) - 1));
    const openPackWindow = pack === null ? undefined : containers.get(pack);
    if (openPackWindow) capacities.set(openPackWindow.itemId, openPackWindow.capacity);

    tabs.replaceChildren(keyBadge(buttonName('l1')));
    for (const place of all) {
      const tab = make('button', '', tabs) as HTMLButtonElement;
      tab.type = 'button';
      tab.tabIndex = -1;
      tab.textContent = placeName(place);
      tab.setAttribute('aria-pressed', String(place === currentTab()));
      tab.addEventListener('click', () => { moveTo({ place, index: firstIn(place) }); body.focus(); });
    }
    tabs.append(keyBadge(buttonName('r1')));

    const ids = windows();
    const at = typeof cursor.place === 'number' ? ids.indexOf(cursor.place) : 0;
    const first = Math.max(0, Math.min(at - SHOWN + 1, ids.length - SHOWN));
    body.replaceChildren();
    const own = make('div', 'inv-own', body);
    section('worn', own);
    section('floor', own);
    const shown = ids.slice(first, first + SHOWN);
    el.style.setProperty('--inv-columns', String(WORN_COLUMNS + FLOOR_COLUMNS + CONTAINER_COLUMNS * shown.length));
    for (const id of shown) section(id, body);
    for (const grid of body.querySelectorAll<HTMLElement>('.inv-grid')) {
      const chosen = grid.querySelector<HTMLElement>('.selected');
      if (chosen && grid.scrollHeight > grid.clientHeight) keepInView(grid, chosen); else updateFade(grid);
    }
    // A smaller bag in the same place keeps the screen as tall as it was.
    if (body.offsetHeight > tallest) { tallest = body.offsetHeight; body.style.minHeight = tallest + 'px'; }
    const free = host.capacity();
    capacity.hidden = free === null;
    const strong = document.createElement('b');
    strong.textContent = free + ' oz';
    capacity.replaceChildren('Capacity ', strong);
    drawInfo();
  }

  /** The line about the selected item, its amount between the two buttons that change it, and what the buttons do. */
  function drawInfo(): void {
    info.replaceChildren();
    const found = itemAt(cursor);
    const subject = carried?.item ?? found?.item;
    const label = make('span', 'gp-label', info);
    if (cursor.place === 'combat' && combat) {
      label.textContent = combat.buttons[cursor.index].title;
      el.dataset.padHolds = '';
      showHints(hints, buttonName, [[['cross'], 'Switch'], [['circle'], 'Close']]);
      return;
    }
    if (carried) label.textContent = 'Moving ' + describe(carried.item).toLowerCase();
    else if (subject) {
      const left = ammunition(cursor);
      label.textContent = describe(subject) + (left === null ? '' : ' · ' + (left || 'nothing') + ' inside');
    }
    else if (cursor.index === UP) label.textContent = 'Back to ' + outerName(cursor.place as number);
    else label.textContent = cursor.place === 'worn' ? WORN_NAMES[WORN_GRID[cursor.index]] + ': empty'
      : cursor.place === 'floor' ? cursor.index === 4 ? 'Floor under you' : 'Floor next to you' : 'Empty';
    const max = subject ? countOf(subject) : 1;
    if (max > 1) {
      const stepper = make('span', 'gp-stepper inv-amount', info);
      make('span', 'inv-selected', stepper).textContent = 'Selected';
      if (hasTriggers()) stepper.append(keyBadge(buttonName('l2')));
      make('output', '', stepper).textContent = (carried ? carried.amount : found ? chosen(found) : max) + ' / ' + max;
      if (hasTriggers()) stepper.append(keyBadge(buttonName('r2')));
    }
    const line: Hint[] = [];
    /** Buttons that do something else when held: they wait for the release (#832). */
    const holds: PanelButton[] = [];
    const add = (button: PanelButton, text: string, hold?: string) => {
      line.push([[button], text, hold]);
      if (hold) holds.push(button);
    };
    if (carried) {
      const home = carried.from.place === cursor.place && carried.from.index === cursor.index;
      const bag = found && host.isContainer(found.item.id) && cursor.place !== 'floor';
      add('cross', home ? 'Put back' : cursor.index === UP ? 'Put in ' + outerName(cursor.place as number) : bag ? 'Put inside' : cursor.place === 'floor' ? 'Drop here' : cursor.place === 'worn' ? 'Wear' : 'Put here');
      add('circle', 'Cancel', 'Close');
    } else {
      if (found) {
        const verb = crossVerb(found.item);
        add('cross', verb ?? '', 'Move');
        if (verb === 'Use on yourself') add('square', 'Use with…');
      }
      if (cursor.index === UP) add('cross', 'Open');
      if (found || typeof cursor.place === 'number') add('triangle', 'More');
      if (hasUp(cursor.place)) add('circle', 'Back to ' + outerName(cursor.place as number), 'Close'); else add('circle', 'Close');
    }
    el.dataset.padHolds = holds.join(' ');
    showHints(hints, buttonName, line);
  }

  function windowsChanged(): void {
    forgetUnanswered();
    for (const [id, { follow }] of opening) {
      if (!containers.get(id)) continue;
      opening.delete(id);
      if (follow) cursor = { place: id, index: 0 };
      // Two bags asked for before either came share one place: the last one to come has it.
      const from = inside.get(id);
      for (const [other, its] of inside) if (from && other !== id && its.place === from.place && containers.get(other) && !leaving.has(other)) {
        leaving.add(other);
        closeWindow(other);
      }
    }
    for (const id of leaving) if (!containers.get(id)) leaving.delete(id);
    for (const [id, from] of inside) if (!containers.get(from.place) || !containers.get(id) && !opening.has(id)) inside.delete(id);
    if (pack !== null && !containers.get(pack) && !opening.has(pack)) pack = null;
    for (const id of opened) if (!containers.get(id) && !opening.has(id)) { opened.delete(id); mine.delete(id); }
    render();
  }
  const resized = () => { tallest = 0; body.style.minHeight = ''; };
  window.addEventListener('resize', resized);
  function close(): void {
    if (closed) return;
    closed = true;
    window.removeEventListener('resize', resized);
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
    } else if (openAt({ place: 'worn', index: WORN_GRID.indexOf(PLAYER_BACKPACK_SLOT) }, false)) {
      pack = [...opening.keys()].pop() ?? null;
    }
    if (pack !== null) cursor = { place: pack, index: 0 };
  }
  if (start && windows().includes(start.place)) {
    cursor = { place: start.place, index: start.index };
    if (start.closes) opened.add(start.place);
  }
  render();
  body.focus();

  return {
    el,
    update(now) {
      if (closed || now - floorAt < FLOOR_MS) return;
      floorAt = now;
      const waiting = opening.size;
      forgetUnanswered();
      if (opening.size !== waiting) render();
      const seen = Array.from({ length: 9 }, (_, i) => { const thing = host.floorItem(floorPosition(i)); return thing ? thing.thingId + 'x' + thing.item.count + '@' + thing.stackPos : ''; }).join() + host.capacity();
      if (seen !== floorSeen) { floorSeen = seen; render(); }
    },
    close,
  };
}
