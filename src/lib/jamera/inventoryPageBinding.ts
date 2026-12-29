import type { ActionSheetHandle } from '../actionSheet';
import { createInventoryPage, type PageCell, type PageSection } from '../inventoryPage';
import { createCombatButtons } from '../combatButtons';
import { windowNames, type OpenContainer } from '../containers';
import type { GameWorld } from '../GameWorld';
import { itemAmount } from '../items/itemAmount';
import { helpsYou, itemTitle, wearSlot, type ItemKinds } from '../items/itemVerb';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { Press } from '../ui/holdPress';
import { carriedItemMenu, mouseOnItem, openCarried, type CarriedItemOptions, type CarriedMenu, type CarriedPlace } from './carriedItemMenu';
import type { CombatModesBindingHandle } from './combatModesBinding';
import type { ContainerBindingHandle } from './containerBinding';
import type { InteractionsHandle, ThingRef } from './interactions';

type Aiming = Pick<InteractionsHandle, 'armUseWith' | 'armTrade' | 'armDrop' | 'offerItem' | 'isArmed' | 'cancelArmed'>;

export interface InventoryPageHost {
  active(): boolean;
  controller(): boolean;
  name: string;
  world: Pick<GameWorld, 'onPlayerAttacked'>;
  combat: CombatModesBindingHandle;
  containers: ContainerBindingHandle;
  kinds: ItemKinds & CarriedItemOptions;
  player(): WirePosition;
  interactions(): Aiming | null;
  renderThumb(id: number, count?: number): HTMLElement | null;
}

interface Spot { bag?: OpenContainer; slot: number; item: MapTileItem }

export function bindInventoryPage(client: GameClient, parent: HTMLElement, host: InventoryPageHost,
  worn: ReadonlyMap<number, MapTileItem>, wornPlace: (slot: number, item: MapTileItem, press: Press | null) => CarriedPlace,
  wornMenu: (slot: number, menu: CarriedMenu, press: Press | null, stayed?: boolean) => ActionSheetHandle) {
  const { containers, kinds } = host, { manager } = containers;
  let page: ReturnType<typeof createInventoryPage> | null = null;
  let combat: ReturnType<typeof createCombatButtons> | null = null;
  let sheet: ActionSheetHandle | null = null;
  let shown: Spot | null | undefined;
  let selected: Spot | null = null, amount = 0, aiming = false, closing = false;
  let calm: ReturnType<typeof setTimeout>, ask: ReturnType<typeof setTimeout> | undefined;
  const opening = new Map<number, { item: MapTileItem; closed: boolean }>();
  let inside: { id: number; item: MapTileItem; depth: number } | null = null;
  const bags = () => manager.byAge.filter(bag => !containers.bodies.has(bag.id));
  const pack = () => {
    const same = bags().filter(bag => bag.itemId === worn.get(PLAYER_BACKPACK_SLOT)?.id && !bag.hasParent);
    return same.find(bag => bag.fromWornSlot) ?? same.find(bag => bag.fromWornSlot === undefined);
  };
  const still = ({ bag, slot, item }: Spot) => !!page && !aiming && (bag
    ? manager.shown.includes(bag) && !manager.isReplaced(bag) && bag.items[slot] === item : worn.get(slot) === item);
  const picture = (item: MapTileItem) => () => host.renderThumb(item.id, item.count) ?? Object.assign(document.createElement('span'), { textContent: '#' + item.id });

  function leave() {
    clearTimeout(ask);
    ask = undefined;
    clearTimeout(calm);
    sheet?.close();
    sheet = null;
    page?.destroy();
    page = null;
    combat?.destroy();
    combat = selected = inside = null;
    shown = undefined;
    aiming = false;
    containers.redraw();
  }
  function close() {
    if (!page) return;
    const windows = new Set(bags().map(bag => bag.id));
    for (const pending of opening.values()) pending.closed = true;
    closing = true; // Until they are closed, its bags do not come back as small windows.
    leave();
    if (host.interactions()?.isArmed) host.interactions()?.cancelArmed();
    containers.whenSent(() => {
      if (!closing) return;
      for (const bag of manager.shown) if (windows.has(bag.id)) containers.close(bag.id);
      closing = false;
      containers.redraw();
    });
  }
  function aim(start: (game: Aiming, end: (cancelled: boolean) => void) => void) {
    const game = host.interactions(), view = page;
    if (!game || !view || aiming) return;
    aiming = true;
    view.visible(false);
    start(game, cancelled => {
      if (page !== view) return;
      if (!cancelled) { close(); return; }
      // Another aim took its place, from a hotkey: the game stays free, and the bags it may need stay open.
      if (host.interactions()?.isArmed) { leave(); return; }
      aiming = false;
      view.visible(true);
      draw();
    });
  }

  /** Only a bag inside the second window replaces its parent. The backpack itself stays open. */
  function windowId(spot: Spot, from: ThingRef, how?: 'separate' | 'auto'): number | null {
    if (!still(spot)) return null;
    const { bag, item, slot } = spot;
    const backpack = !bag && slot === PLAYER_BACKPACK_SLOT;
    if (backpack && pack() || inside?.item === item && manager.shown.some(b => b.id === inside?.id)) return null;
    if (!bag && !backpack && manager.kept?.itemId === item.id) {
      for (const other of bags()) if (other !== pack() && other !== manager.kept) containers.close(other.id);
    }
    if (!bag && manager.showKept(item.id) !== null) return null;
    if (how !== 'separate' && bag && bag !== pack()) {
      manager.awaitOther(bag.id, true, item.id);
      if (inside?.id === bag.id) inside.depth++;
      return bag.id;
    }
    for (const [id, pending] of opening) if (pending.item === item && manager.inUse(id)) return null;
    const id = manager.nextFreeId(false, !bag, from.position, item);
    if (id === null) return null;
    opening.set(id, { item, closed: false });
    if (bag && bag === pack()) inside = { id, item, depth: 0 };
    return id;
  }
  function open(spot: Spot, how?: 'auto') {
    const view = page;
    containers.use(spot.item, from => {
      if (page === view) openCarried(client, from, () => windowId(spot, from, how));
    });
  }
  function askPack() {
    ask = undefined;
    const item = worn.get(PLAYER_BACKPACK_SLOT);
    if (page && item && !pack() && !manager.awaitingWorn) open({ item, slot: PLAYER_BACKPACK_SLOT }, 'auto');
  }

  function answers(spot: Spot, press: Press | null, part?: number) {
    const { bag, slot, item } = spot;
    const from = containers.find(item)!;
    const place = bag ? containers.place(bag.id, slot, item, press) : wornPlace(slot, item, press);
    return carriedItemMenu(client, {
      ...kinds,
      armUseWith: source => aim((game, end) => game.armUseWith(source, end)),
      armTrade: source => aim((game, end) => game.armTrade(source, end)),
    }, from, part ?? itemAmount(item), {
      ...place, windowId: () => windowId(spot, from),
      newWindowId: bag && bag !== pack() ? () => windowId(spot, from, 'separate') : undefined,
      show: part === undefined ? menu => showMenu(spot, menu, press) : undefined,
    });
  }
  function showMenu(spot: Spot, menu: CarriedMenu, press: Press | null, stayed = false) {
    const { bag, slot, item } = spot;
    for (const action of menu.actions) {
      const run = action.onSelect;
      action.onSelect = () => { if (still(spot)) run(); };
    }
    sheet?.close();
    sheet = bag ? containers.openMenu(item, menu, press, stayed) : wornMenu(slot, menu, press, stayed);
  }
  function menu(spot: Spot, press: Press | null) {
    if (!still(spot)) return;
    const part = selected?.item === spot.item ? amount : undefined;
    if (part === undefined) choose(spot);
    showMenu(spot, answers(spot, press, part).menu, press, !!press);
  }
  function tap(spot: Spot) {
    if (!still(spot)) return;
    const { bag, item } = spot;
    if (bag && containers.bodies.has(bag.id) && !host.interactions()?.isArmed) { containers.take(item); return; }
    if (kinds.isContainer(item.id)) open(spot);
    else if (host.interactions()?.isArmed) {
      containers.use(item, from => { if (still(spot) && host.interactions()?.offerItem(from)) close(); });
      return;
    }
    choose(spot);
  }
  function choose(spot: Spot | null) {
    selected = spot;
    amount = spot ? itemAmount(spot.item) : 0;
    draw();
  }
  function bar(spot: Spot) {
    const { item, bag } = spot, { id } = item;
    const valid = () => selected === spot && still(spot);
    const itself = client.getProtocol().actions.useOnItself?.(id, itemAmount(item));
    const target = !itself && !kinds.isContainer(id) && kinds.needsTarget(id);
    const verb = kinds.isContainer(id) ? 'Open' : itself ? 'Change' : target ? 'Use' : !bag ? 'Take off'
      : wearSlot(kinds, id, slot => worn.has(slot)) !== null ? 'Wear' : kinds.useVerb(id);
    page?.choose({
      name: itemTitle(kinds, id), picture: picture(item), amount, max: itemAmount(item), verb: verb ?? 'Use',
      change: value => { if (valid()) amount = value; },
      use: itself && !itself.plain ? undefined : () => { if (valid()) answers(spot, null, amount).primary(); },
      self: target && helpsYou(kinds.nameOf(id)) ? () => { if (valid()) containers.use(item, from => kinds.useOnSelf?.(from)); } : undefined,
      drop: where => {
        if (!valid()) return;
        const { moveTo } = answers(spot, null, amount);
        if (where) aim((game, end) => game.armDrop(containers.find(item)!, to => moveTo(() => to), end));
        else moveTo(host.player);
      },
      more: () => { if (valid()) menu(spot, null); },
    });
  }

  function cell(slot: number, bag?: OpenContainer): PageCell | null {
    const item = bag ? bag.items[slot] : worn.get(slot);
    if (!item) return null;
    const spot = { bag, slot, item }, kept = manager.kept;
    const count = !bag && kept?.itemId === item.id ? kept.items.reduce((sum, thing) => sum + itemAmount(thing), 0) : itemAmount(item);
    return {
      picture: picture(item), count, selected: selected?.item === item, tap: () => tap(spot), menu: press => menu(spot, press),
      mouse(press, event) {
        if (!still(spot)) return;
        const at = { by: 'mouse', x: event.clientX, y: event.clientY } as const;
        if (press === 'right') menu(spot, at);
        else mouseOnItem(press, event, kinds, answers(spot, at), () => tap(spot), () => menu(spot, at));
      },
    };
  }
  function draw() {
    if (!page || aiming) return;
    if (selected && !still(selected)) selected = null;
    const names = windowNames(manager.shown), backpack = pack();
    const section = (kind: PageSection['kind'], bag?: OpenContainer): PageSection => ({
      kind, id: bag?.id, name: bag ? names.get(bag.id)! : 'Backpack',
      detail: kind === 'body' ? bag?.hasParent ? '' : 'Tap to take' : bag ? bag.items.length + ' / ' + bag.capacity : '',
      up: bag?.hasParent ? () => {
        if (manager.shown.includes(bag) && !manager.isReplaced(bag)) {
          if (inside?.id === bag.id) {
            if (!inside.depth) { containers.close(bag.id); return; }
            inside.depth--;
          }
          containers.up(bag.id);
        }
      } : undefined,
      cells: Array.from({ length: bag ? Math.max(bag.capacity, bag.items.length) : 20 }, (_, i) => bag ? cell(i, bag) : null),
    });
    const sections: PageSection[] = [{ kind: 'worn', name: host.name, cells: Array.from({ length: 10 }, (_, i) => cell(i + 1)) }];
    for (const body of manager.shown) if (containers.bodies.has(body.id)) sections.push(section('body', body));
    sections.push(section('pack', backpack));
    const other = bags().find(bag => bag !== backpack);
    if (other) sections.push(section('other', other));
    page.draw(sections, () => choose(null));
    if (shown !== selected) {
      shown = selected;
      if (selected) bar(selected); else page.choose(null);
    }
  }
  function show() {
    if (host.controller() || page) return;
    closing = false;
    combat = createCombatButtons(host.combat, true);
    page = createInventoryPage(parent, combat.el, close);
    containers.redraw();
    draw();
    askPack();
  }

  /** The small windows over the game, while the page is closed. The one of the backpack stands on the left, whatever bag it shows. */
  let first = -1;
  function left(all = bags()) {
    const own = all.filter(bag => bag.fromWornSlot && bag !== manager.kept);
    const bag = own.find(b => !b.hasParent) ?? own.find(b => b.id === first) ?? own[0] ?? pack();
    if (bag) first = bag.id;
    return bag;
  }
  function openPack() {
    const item = worn.get(PLAYER_BACKPACK_SLOT);
    if (!item) return;
    if (manager.awaitingWorn) { // Asked for by the page, which closed before the answer: now it is wanted after all.
      for (const pending of opening.values()) if (pending.item === item) pending.closed = false;
      return;
    }
    containers.use(item, from => {
      openCarried(client, from, () => pack() ? null : manager.nextFreeId(false, true, from.position, item));
    });
  }
  /** What the bag button does. */
  function toggleBags() {
    if (page) { close(); return; }
    if (!worn.has(PLAYER_BACKPACK_SLOT)) { show(); return; } // One sees that there is none.
    if (closing) { containers.whenSent(() => { if (!page && !left()) openPack(); }); return; } // The bags of the page: one sees none open.
    if (!left()) { openPack(); return; }
    const open = bags();
    containers.whenSent(() => { if (!page) for (const bag of open) if (manager.shown.includes(bag)) containers.close(bag.id); });
  }
  /** Null while the page has the bags. */
  function smallWindows() {
    if (page || closing) return null;
    const all = bags(), own = left(all), others = all.filter(bag => bag !== own);
    return {
      // Only with a controller there can be more: its own inventory has them all.
      list: own ? [own, ...others.slice(-1)] : others.slice(-2),
      // The bag in the backpack stands beside it then. On its way up it is the backpack in a moment, and using that again would close it.
      beside: all.length === 1 && own?.hasParent && worn.has(PLAYER_BACKPACK_SLOT) ? () => { if (!manager.isReplaced(own)) openPack(); } : undefined,
    };
  }
  /** The way up from a bag can end at the backpack that is open already, and a third window takes the place of the second. */
  function oneTooMany(opened?: OpenContainer) {
    const all = bags(), item = worn.get(PLAYER_BACKPACK_SLOT)?.id;
    const same = all.filter(bag => bag.itemId === item && !bag.hasParent && !bag.onFloor && bag !== manager.kept);
    if (same.length > 1) return same.find(bag => bag !== left(same));
    if (page || all.length < 3) return undefined;
    const newest = opened ?? all[all.length - 1];
    return all.find(bag => bag !== left(all) && bag !== newest);
  }
  function changed(opened?: OpenContainer, source?: MapTileItem) {
    if (opened) {
      const pending = opening.get(opened.id);
      opening.delete(opened.id);
      // An unanswered request can lose its number to a later one.
      if (pending?.closed && pending.item === source) {
        containers.close(opened.id);
        if (page && source === worn.get(PLAYER_BACKPACK_SLOT)) askPack();
        return;
      }
    }
    if (!host.active() || host.controller() || closing) return;
    const extra = oneTooMany(opened);
    if (extra) { containers.close(extra.id); return; }
    if (!page) return;
    if (inside && !manager.inUse(inside.id)) inside = null;
    const backpack = pack(), others = bags().filter(bag => bag !== backpack);
    if (others.length > 1) { containers.close(others[0].id); return; }
    draw();
  }
  host.world.onPlayerAttacked = () => {
    if (!page) return;
    page.attacked(true);
    clearTimeout(calm);
    calm = setTimeout(() => page?.attacked(false), 5000);
  };
  const stop = manager.subscribe(changed), stopKept = manager.subscribeKept(draw);
  return {
    show, close, leave, changed, toggleBags, smallWindows, controller: host.controller,
    wornChanged(slot: number) {
      draw();
      if (page && slot === PLAYER_BACKPACK_SLOT && !ask) askPack();
    },
    get visible() { return !!page && !aiming; },
    destroy() { closing = false; stop(); stopKept(); leave(); host.world.onPlayerAttacked = null; },
  };
}
