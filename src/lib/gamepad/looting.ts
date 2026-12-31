import { EXCLUSIVE_OPEN_TTL_MS, type ContainerManager, type OpenContainer } from '../containers';
import type { OpenableThing } from '../jamera/interactions';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { Direction } from '../player';
import type { Body } from './lootBodies';
import type { LootPad } from './mapping';

/** Calm has to last this long before the loot button loots: a press at the last blow was meant for the monster. */
const SETTLE_MS = 300;
/** In a fight the selection goes this long after its last use. */
const RECALL_MS = 2500;
/** The server answers well within this, or not at all. */
const ANSWER_MS = 5000;
/**
 * Many uses change nothing in the body, so no answer comes. After this, or three times as long as the server last
 * took on a slow connection, the next press counts again.
 */
const USE_MS = 1000;
/** A press that comes while the first body is still opening waits this long for something to take. */
const OPENING_MS = 1000;
/** How long an empty body stays, to see that it was empty. */
const EMPTY_MS = 900;
/** Losing this share of the full health at once ends the selection in a fight. */
const HARD_HIT = .1;
/** With health missing, a heal on the loot button stays a heal this long after the fight and after each heal. */
const HEAL_MS = 3000;
export const LOOT_COLUMNS = 3;

export interface LootWindow {
  readonly body: Body;
  readonly position: WirePosition;
  /** The server's number for it, once asked. */
  id: number | null;
  askedAt: number;
  open: OpenContainer | null;
  /** It had something in it. */
  filled: boolean;
  emptySince: number;
}
export interface LootView {
  windows: readonly LootWindow[];
  /** The selected item, or null while the buttons are hotkeys. */
  selected: { window: LootWindow; item: MapTileItem } | null;
  /** On its way to the backpack. */
  taking: ReadonlySet<MapTileItem>;
}

export interface LootingHost {
  containers: ContainerManager;
  player(): WirePosition;
  bodies: {
    danger(now: number): boolean;
    reachable(): Array<{ body: Body; thing: OpenableThing }>;
    forget(body: Body): void;
    at(thing: OpenableThing): Body;
    readonly lastKill: number;
  };
  /** Uses the body; `asked` gets the window number the server will answer with. */
  open(thing: OpenableThing, asked: (id: number, itemId: number) => void): boolean;
  close(id: number): void;
  /** Moves the whole pile to the backpack. */
  take(id: number, index: number, item: MapTileItem): boolean;
  /** Moves the whole pile to the floor under the player. */
  drop(id: number, index: number, item: MapTileItem): boolean;
  /** Uses it where it lies. */
  use(id: number, index: number, item: MapTileItem): void;
  /** What `use` does with it, in a word for the button, or null for nothing. */
  useOf(item: MapTileItem): string | null;
  /** The hotkey on the loot button heals the player. */
  buttonHeals(): boolean;
  notice(text: string): void;
  changed(view: LootView): void;
}

const NOT_YOURS = /not the owner/i;
const withinReach = (a: WirePosition, b: WirePosition) => a.z === b.z && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;
const sameItems = (a: OpenContainer, b: OpenContainer) => a.items.length === b.items.length
  && a.items.every((item, i) => item.id === b.items[i].id && item.count === b.items[i].count);

/**
 * Looting with a controller (#766): one row with a small window for each body.
 * While an item is selected, the loot button takes it, triangle uses it where
 * it lies, square drops it (#947), circle closes the row and the D-pad moves on. A fight takes the selection away at once, so that
 * those buttons are hotkeys again; the bodies stay open.
 */
export function createLooting(host: LootingHost) {
  const { containers, bodies } = host;
  let windows: LootWindow[] = [];
  /** Bodies still to be opened, one after the other: the server drops a second use that comes too soon. */
  let toOpen: Body[] = [];
  let cursor: { window: LootWindow; item: MapTileItem } | null = null;
  let inHand = false;
  let handUsed = 0;
  let openedAt = -Infinity;
  /** In the order of the presses; the first one is with the server. A use waits its turn too: a take before it moves the items. */
  let takes: Array<{ window: LootWindow; item: MapTileItem; does: 'take' | 'drop' | 'use' }> = [];
  let sentAt: number | null = null;
  /** The place in its body the first one was sent with. */
  let sentFrom = 0;
  /** How long the server took for its last answer. */
  let answerTook = 0;
  let fighting = false;
  let calmSince = -Infinity;
  let health = 1;
  let healedAt = -Infinity;
  let dirty = false;
  /** Asked for, but no longer wanted: they go as soon as the server opens them. */
  let unwanted: Array<{ id: number; until: number }> = [];

  const taking = (item: MapTileItem) => takes.some(take => take.item === item && take.does !== 'use');
  const left = (window: LootWindow) => window.open?.items.filter(item => !taking(item)) ?? [];
  const waiting = () => toOpen.length > 0 || windows.some(window => !window.open);

  function drop() { inHand = false; dirty = true; }
  function hold(now: number) {
    inHand = true;
    handUsed = now;
    settle();
    dirty = true;
  }
  /** Keeps the cursor on something that can be taken: near `index`, else in the nearest window. */
  function settle(index = 0) {
    if (cursor && windows.includes(cursor.window) && left(cursor.window).includes(cursor.item)) return;
    const at = cursor ? windows.indexOf(cursor.window) : -1;
    if (at >= 0) {
      const items = windows[at].open?.items ?? [], free = left(windows[at]);
      const next = free.find(item => items.indexOf(item) >= index) ?? free[free.length - 1];
      if (next) { cursor = { window: windows[at], item: next }; return; }
    }
    const others = at < 0 ? windows : [...windows.slice(at + 1), ...windows.slice(0, at).reverse()];
    const window = others.find(other => left(other).length);
    // The body that had the selection keeps its place in the row until it closes.
    if (window) cursor = { window, item: left(window)[0] };
    else if (at < 0) cursor = null;
  }
  const selected = () => inHand && cursor && left(cursor.window).includes(cursor.item) ? cursor : null;

  function remove(window: LootWindow, done: boolean) {
    const at = windows.indexOf(window);
    if (at < 0) return;
    const had = cursor?.window === window;
    if (takes[0]?.window === window) sentAt = null;
    takes = takes.filter(take => take.window !== window);
    windows = windows.filter(other => other !== window);
    if (done) bodies.forget(window.body);
    if (had) {
      const near = [...windows.slice(at), ...windows.slice(0, at).reverse()].find(other => left(other).length);
      cursor = near ? { window: near, item: left(near)[0] } : null;
    }
    if (!windows.length && !toOpen.length) inHand = false;
    dirty = true;
  }
  function shut(window: LootWindow, done: boolean) {
    remove(window, done); // First: a close is heard at once.
    letGo(window);
  }
  /** The server's side of a window that is no longer in the row. */
  function letGo({ id, open, askedAt }: LootWindow) {
    if (id === null) return;
    if (!open) unwanted.push({ id, until: askedAt + EXCLUSIVE_OPEN_TTL_MS });
    else if (containers.get(id) === open) host.close(id);
  }

  function openNext(now: number) {
    if (windows.some(window => !window.open)) return;
    while (toOpen.length) {
      const body = toOpen.shift()!;
      const found = bodies.reachable().find(other => other.body === body);
      if (!found || windows.some(window => window.body === body)) continue;
      const window: LootWindow = { body, position: body.position, id: null, askedAt: now, open: null, filled: false, emptySince: 0 };
      if (!host.open(found.thing, id => { window.id = id; }) || window.id === null) continue;
      place(window);
      return;
    }
    if (!windows.length && inHand) drop(); // None could be opened: the next press tries again.
  }
  /** West to east like the bodies on the map, so that the row and the world agree. */
  function place(window: LootWindow) {
    const order = bodies.reachable().map(other => other.body);
    const rank = (other: LootWindow) => { const at = order.indexOf(other.body); return at < 0 ? Infinity : at; };
    const at = windows.findIndex(other => rank(other) > rank(window));
    windows = at < 0 ? [...windows, window] : [...windows.slice(0, at), window, ...windows.slice(at)];
    dirty = true;
  }

  function sendTake(now: number) {
    while (takes.length && sentAt === null) {
      const { window, item, does } = takes[0];
      const index = window.open?.items.indexOf(item) ?? -1;
      // An answer can come before the next frame, and a fight can have begun by then.
      if (index >= 0 && window.id !== null && (does === 'take' || !bodies.danger(now))) {
        if (does === 'use') host.use(window.id, index, item);
        if (does === 'use' || host[does](window.id, index, item)) { sentAt = now; sentFrom = index; return; }
      }
      takes.shift();
      dirty = true;
    }
  }
  /** Nothing more is taken by itself: the items are where they were. */
  function stopTaking() {
    // The selection had moved on from this one. A use leaves it where it is, so then it stays where the player put it.
    const first = takes.find(take => take.does !== 'use');
    takes = [];
    sentAt = null;
    if (first && windows.includes(first.window)) cursor = first;
    dirty = true;
  }

  function followContainers() {
    const now = performance.now();
    const late = unwanted.filter(({ id }) => containers.get(id));
    unwanted = unwanted.filter(other => !late.includes(other));
    for (const { id } of late) if (!containers.get(id)?.field) host.close(id);
    for (const window of windows) {
      if (!windows.includes(window)) continue;
      const current = window.id === null ? undefined : containers.get(window.id);
      if (window.open && (!current || containers.isClosing(window.id!))) { remove(window, false); continue; }
      if (!current || current === window.open) continue;
      const before = window.open;
      // Another container took over this window number: it is not the body.
      if (current.field || before && current.itemId !== before.itemId && !sameItems(before, current)) { remove(window, false); continue; }
      window.open = current;
      dirty = true;
      if (!before) {
        answerTook = now - window.askedAt;
        window.filled = current.items.length > 0;
        window.emptySince = now;
        continue;
      }
      // The server describes a window again when the body decays: the same things, as new objects.
      const renew = (item: MapTileItem) => sameItems(before, current) ? current.items[before.items.indexOf(item)] ?? item : item;
      takes = takes.map(take => take.window === window ? { ...take, item: renew(take.item) } : take);
      if (cursor?.window === window) cursor = { window, item: renew(cursor.item) };
    }
    const first = takes[0];
    if (first?.does === 'use' && sentAt !== null && first.window.open && !first.window.open.items.includes(first.item)) {
      // One of a pile was used: what is left of it lies in the same place.
      const rest = first.window.open.items[sentFrom];
      const same = rest && !seen.has(rest) && rest.id === first.item.id ? rest : null;
      takes = takes.slice(1).map(take => same && take.item === first.item ? { ...take, item: same } : take);
      if (same && cursor?.item === first.item) cursor = { window: first.window, item: same };
      sentAt = null;
    } else if (first && sentAt !== null && first.window.open && !first.window.open.items.includes(first.item)) {
      const { items } = first.window.open;
      // A smaller pile in its place: the rest did not fit.
      const rest = items.find(item => !seen.has(item) && item.id === first.item.id && (item.count ?? 1) < (first.item.count ?? 1));
      takes.shift();
      sentAt = null;
      if (rest) { takes = []; cursor = { window: first.window, item: rest }; host.notice('Not everything fits.'); }
    }
    for (const window of windows) for (const item of window.open?.items ?? []) seen.add(item);
    for (const window of [...windows]) if (window.open && !window.open.items.length && window.filled) shut(window, true);
    settle(lastIndex);
    openNext(now);
    sendTake(now);
    dirty = true;
  }
  /** Everything that was in a window before the last change. */
  const seen = new WeakSet<MapTileItem>();
  let lastIndex = 0;
  const off = containers.subscribe(() => { followContainers(); flush(); });

  function flush() {
    if (!dirty) return;
    dirty = false;
    host.changed({ windows, selected: selected(), taking: new Set(takes.filter(take => take.does !== 'use').map(take => take.item)) });
  }

  /** The item `direction` leads to from the selected one, straight on into the next body. */
  function neighbour(direction: Direction): typeof cursor {
    if (!cursor?.window.open) return null;
    const { window } = cursor, items = window.open!.items, from = items.indexOf(cursor.item);
    const column = from % LOOT_COLUMNS, row = Math.floor(from / LOOT_COLUMNS);
    if (direction === Direction.North || direction === Direction.South) {
      const by = direction === Direction.North ? -1 : 1;
      for (let line = row + by; line >= 0 && line * LOOT_COLUMNS < items.length; line += by) {
        const there = items.slice(line * LOOT_COLUMNS, (line + 1) * LOOT_COLUMNS);
        const item = there.slice(0, column + 1).reverse().concat(there.slice(column + 1)).find(other => !taking(other));
        if (item) return { window, item };
      }
      return null;
    }
    const by = direction === Direction.East ? 1 : -1;
    for (let at = column + by; at >= 0 && at < LOOT_COLUMNS && row * LOOT_COLUMNS + at < items.length; at += by) {
      const item = items[row * LOOT_COLUMNS + at];
      if (!taking(item)) return { window, item };
    }
    for (let w = windows.indexOf(window) + by; w >= 0 && w < windows.length; w += by) {
      const free = left(windows[w]), all = windows[w].open?.items ?? [];
      if (!free.length) continue;
      const lineOf = (item: MapTileItem) => Math.floor(all.indexOf(item) / LOOT_COLUMNS);
      const lines = Math.max(...free.map(lineOf)), line = Math.min(row, lines);
      const there = free.filter(item => lineOf(item) === line);
      const choice = there.length ? there : free;
      return { window: windows[w], item: choice[by > 0 ? 0 : choice.length - 1] };
    }
    return null;
  }

  return {
    get selected() { return selected(); },
    get open() { return windows.length > 0; },
    /** Once per frame, before the buttons are read: what looting asks of them now. */
    update(now: number, button: LootPad['button']): LootPad {
      const danger = bodies.danger(now);
      // Whatever is still waiting its turn must not be used or dropped in the middle of a fight.
      if (danger && !fighting) { drop(); takes = takes.filter((take, at) => take.does === 'take' || at === 0 && sentAt !== null); }
      if (fighting && !danger) calmSince = now;
      fighting = danger;
      if (inHand && fighting && now - handUsed >= RECALL_MS) drop();
      // All of them leave the row before the first close is sent: each one is heard at once and would send the next take.
      const far = windows.filter(window => !withinReach(host.player(), window.position));
      for (const window of far) remove(window, false);
      for (const window of far) letGo(window);
      for (const window of [...windows]) {
        if (!window.open && now - window.askedAt >= ANSWER_MS) shut(window, false);
        else if (window.open && !window.filled && !window.open.items.length && now - window.emptySince >= EMPTY_MS) shut(window, true);
      }
      unwanted = unwanted.filter(other => now < other.until);
      if (sentAt !== null && takes[0]?.does === 'use') {
        // What waited behind it goes as well: where the items lie by now is not known.
        if (now - sentAt >= Math.min(ANSWER_MS, Math.max(USE_MS, 3 * answerTook))) stopTaking();
      }
      else if (sentAt !== null && now - sentAt >= ANSWER_MS) { stopTaking(); host.notice('The server did not answer.'); }
      openNext(now);
      sendTake(now);
      flush();
      const calm = !fighting && now - calmSince >= SETTLE_MS;
      const opening = inHand && waiting() && now - openedAt < OPENING_MS;
      const heals = health < 1 && now - Math.max(calmSince, healedAt) < HEAL_MS && host.buttonHeals();
      const ready = calm && !inHand && !heals ? bodies.reachable().map(other => other.body) : [];
      // The last blow can fall long before the body does.
      const offers = calm && !inHand && !heals && now - bodies.lastKill >= SETTLE_MS
        && (windows.some(window => left(window).length) || ready.some(body => !windows.some(window => window.body === body)));
      return { button, press: selected() || opening ? 'take' : offers ? 'loot' : 'none', dpad: windows.length > 0,
        ...selected() && { use: host.useOf(selected()!.item) } };
    },
    /** Opens every own body within reach and gives the selection back. */
    loot(now: number) {
      const known = new Set([...toOpen, ...windows.map(window => window.body)]);
      toOpen.push(...bodies.reachable().map(({ body }) => body).filter(body => !known.has(body)));
      if (toOpen.length) openedAt = now;
      hold(now);
      openNext(now);
      flush();
    },
    /** A body the player opened with another button; its window has this number. */
    expect(id: number, thing: OpenableThing, now: number) {
      place({ body: bodies.at(thing), position: { ...thing.position }, id, askedAt: now, open: null, filled: false, emptySince: 0 });
      openedAt = now;
      if (!fighting) hold(now);
      flush();
    },
    /** Without a selection the D-pad only brings it back. */
    move(direction: Direction, now: number) {
      if (!selected()) { hold(now); flush(); return; }
      handUsed = now;
      const next = neighbour(direction);
      if (next) { cursor = next; dirty = true; flush(); }
    },
    /** The selected item goes to the backpack or to the floor, or is used where it lies. */
    take(now: number, does: 'take' | 'drop' | 'use' = 'take') {
      const item = selected();
      if (!item || does === 'use' && !host.useOf(item.item)) return;
      handUsed = now;
      lastIndex = item.window.open!.items.indexOf(item.item);
      takes.push({ ...item, does });
      settle(lastIndex);
      dirty = true;
      sendTake(now);
      flush();
    },
    /** R3 on a body that is open already: true, and the selection is there again. */
    resume(thing: OpenableThing, now: number): boolean {
      if (!windows.length) return false;
      const body = bodies.at(thing), window = windows.find(other => other.body === body);
      if (!window) return false;
      const first = left(window)[0];
      if (first) cursor = { window, item: first };
      hold(now);
      flush();
      return true;
    },
    /** A mouse or finger takes this one. */
    pick(id: number, item: MapTileItem, now: number) {
      const window = windows.find(other => other.id === id);
      if (!window || !left(window).includes(item)) return;
      cursor = { window, item };
      hold(now);
      this.take(now);
    },
    /** Circle: the player is done with these bodies, also with what is left in them. */
    closeAll() {
      // Everything is let go before the first close is sent, because each one is heard at once.
      const all = windows;
      for (const body of [...toOpen, ...all.map(window => window.body)]) bodies.forget(body);
      windows = []; toOpen = []; takes = []; sentAt = null; cursor = null; inHand = false; dirty = true;
      for (const window of all) letGo(window);
      flush();
    },
    /** The server's refusal of a move or of a body. */
    refused(reason: string) {
      const asked = windows.find(window => !window.open);
      if (asked && NOT_YOURS.test(reason)) {
        remove(asked, true);
        if (asked.id !== null) containers.close(asked.id); // Answered: its window number is free.
        host.notice(reason);
      }
      else if (sentAt !== null) { stopTaking(); host.notice(reason); }
      flush();
    },
    /** The loot button was pressed as a hotkey: with a heal on it, the next press may be meant for that too. */
    buttonUsed(now: number) { healedAt = now; },
    health(share: number) {
      const lost = health - share;
      if (inHand && fighting && lost >= HARD_HIT - 1e-9) drop();
      health = share;
      flush();
    },
    destroy() { off(); windows = []; toOpen = []; takes = []; cursor = null; dirty = true; flush(); },
  };
}
export type Looting = ReturnType<typeof createLooting>;
