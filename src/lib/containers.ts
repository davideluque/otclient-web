import type { ContainerOpenEvent, MapTileItem, WirePosition } from './net/common/types';
import { containerSlotOf } from './net/common/virtualPosition';

/** Where a container is that was opened from the floor: how many bags are around it, so 0 for a body itself, and the outermost one. */
export interface OnFloor {
  deep: number;
  tile: WirePosition;
  /** Unknown until it is shown. */
  outermost?: number;
}

/** One open container window, mirrored from the server's packets. */
export interface OpenContainer {
  /** Window id (cid, 0–15) — the server addresses every update by it. */
  id: number;
  /** Client id of the container item itself (bag, corpse, depot…). */
  itemId: number;
  name: string;
  capacity: number;
  field?: boolean;
  /**
   * Whether it lies in another bag. For some servers the tile is around what lies on the floor, and they say yes to that
   * too: here it is no, as long as `onFloor` is certain.
   */
  hasParent: boolean;
  /** What the server said, for when `onFloor` is not certain any more. */
  serverSaysParent?: boolean;
  /** Absent when it is carried, or nobody knows. */
  onFloor?: OnFloor;
  items: MapTileItem[];
  /**
   * Whether this client asked for the window from the worn backpack or quiver: true, false,
   * or unknown when the server opened it by itself. It stays while the server
   * describes the same window again, for a bag inside it and on the way back up.
   */
  fromWornSlot?: boolean;
}

/** A field has no spare places to count. Leave a drop target when the last thing goes. */
export function containerCells({ items, field, capacity }: OpenContainer): number {
  return Math.max(items.length, field ? 1 : capacity);
}

/** What a client knows of its windows and no server says again: for the next session, when the character stayed in the game. */
type KnownWindow = Pick<OpenContainer, 'itemId' | 'name' | 'fromWornSlot' | 'onFloor'>;
export interface KnownWindows {
  windows: ReadonlyMap<number, KnownWindow>;
  /** The one in the background, and whether the player looks into it. */
  kept: { id: number; shown: boolean } | null;
}

/** What stands above each window, by its number: those that share a name are counted, so that a menu can name one of them. */
export function windowNames(windows: readonly OpenContainer[]): Map<number, string> {
  return new Map(windows.map(({ id, name }) => {
    const alike = windows.filter(other => other.name === name);
    return [id, alike.length > 1 ? name + ' ' + (alike.findIndex(other => other.id === id) + 1) : name];
  }));
}

/** The server rejects window ids above 0x0F (player.cpp addContainer). */
export const MAX_CONTAINER_ID = 0x0f;
const PENDING_OPEN_TTL_MS = 5_000;
/** The controller's requests keep their number longer, against a very late answer. Not forever: a refused one gets none. */
export const EXCLUSIVE_OPEN_TTL_MS = 15_000;

/** So long a window counts as another bag's when the server does not say what became of it. */
const REPLACED_MS = 8000;

function saysTheSame(window: OpenContainer, event: ContainerOpenEvent, hasParent: boolean): boolean {
  return window.field === event.field && window.itemId === event.containerItemId && window.name === event.name && window.capacity === event.capacity
    && window.hasParent === hasParent && window.items.length === event.items.length
    && window.items.every(({ id, count }, slot) => id === event.items[slot].id && count === event.items[slot].count);
}

/**
 * Client-side mirror of the player's open containers. Bindings feed it
 * parsed 0x6E–0x72 events; the pane renders from it via subscribe().
 * Version-agnostic — everything version-specific stays in the parsers.
 */
export class ContainerManager {
  private containers = new Map<number, OpenContainer>();
  private pendingOpenIds = new Map<number, number>();
  /** What the last request for each window number was for, until the answer. */
  private asked = new Map<number, { fromWornSlot: boolean; onFloor?: OnFloor; expiresAt: number; source?: MapTileItem }>();
  /** The requests for another bag in the same window (Up, a bag inside it) that still wait for their answer: the `onFloor` of each bag, and the kind of the last `bag` inside. */
  private others = new Map<number, { onFloor: (OnFloor | undefined)[]; expiresAt: number; bag?: number }>();
  /** The windows that these requests were sent for, and until when: their number belongs to the other bag already. */
  private replaced = new WeakMap<OpenContainer, number>();
  /** Windows this client asked the server to close. They stay listed until the answer. */
  private closingIds = new Set<number>();
  private listeners = new Set<(opened?: OpenContainer, source?: MapTileItem) => void>();
  /** The window that stays open in the background, and whether the player looks into it now. */
  private keptId: number | null = null;
  private keptItem = 0;
  private keptShown = false;
  private keptListeners = new Set<() => void>();
  private known: KnownWindows | null = null;

  /** Open windows sorted by id — stable pane order across updates. Without the one in the background. */
  get list(): OpenContainer[] {
    return [...this.containers.values()].filter(c => !this.isHidden(c.id)).sort((a, b) => a.id - b.id);
  }

  /** The windows to draw: those of `list` that are not on their way out. */
  get shown(): OpenContainer[] {
    return this.list.filter(c => !this.isClosing(c.id));
  }

  /** A controller makes room for a new bag by closing the oldest. Window numbers are reused. */
  get byAge(): OpenContainer[] {
    return [...this.containers.values()].filter(c => !this.isHidden(c.id) && !this.isClosing(c.id));
  }

  get(id: number): OpenContainer | undefined {
    return this.containers.get(id);
  }

  /** For the manager of the next session, before this one is cleared. */
  get whatIsKnown(): KnownWindows {
    return { windows: new Map(this.containers), kept: this.keptId === null ? null : { id: this.keptId, shown: this.keptShown } };
  }

  /** The windows of the session before, until the server has described those that are still open. */
  recall(known: KnownWindows | null): void {
    this.known = known;
  }

  /** The same window in the session before, and only once: a later one with its number is another. */
  private recalled({ containerId: id, containerItemId, name }: ContainerOpenEvent): KnownWindow | undefined {
    const { known } = this, was = known?.windows.get(id);
    if (!known || !was || this.containers.has(id) || was.itemId !== containerItemId || was.name !== name) return undefined;
    if (known.kept?.id === id) { this.keptId = id; this.keptItem = was.itemId; this.keptShown = known.kept.shown; }
    return was;
  }

  /** The window kept open in the background, shown or not (the quiver's). */
  get kept(): OpenContainer | undefined {
    return this.keptId === null ? undefined : this.containers.get(this.keptId);
  }

  /** A number for a window to keep in the background: the last free one, clear of the player's. */
  askKept(itemId: number): number | null {
    this.prunePendingOpenIds();
    if (this.keptId !== null) this.pendingOpenIds.delete(this.keptId);
    for (let id = MAX_CONTAINER_ID; id >= 0; id--) {
      if (this.containers.has(id) || this.pendingOpenIds.has(id)) continue;
      const expiresAt = Date.now() + PENDING_OPEN_TTL_MS;
      this.pendingOpenIds.set(id, expiresAt);
      this.asked.set(id, { fromWornSlot: false, expiresAt });
      this.keptId = id;
      this.keptItem = itemId;
      this.keptShown = false;
      return id;
    }
    return null;
  }

  /** The player opens something worn right now: the answer is still to come. */
  get awaitingWorn(): boolean {
    const now = Date.now();
    return [...this.asked.values()].some(({ fromWornSlot, expiresAt }) => fromWornSlot && expiresAt > now);
  }

  /** Keeps an open window from now on; it stays on screen when the player opened it. */
  keep(id: number): void {
    this.keptId = id;
    this.keptItem = this.containers.get(id)?.itemId ?? 0;
    this.keptShown = this.containers.get(id)?.fromWornSlot === true;
    this.notify();
  }

  /** Shows the window in the background when it is this item's, or as soon as it comes. Its number, or null. */
  showKept(itemId: number): number | null {
    if (this.keptId === null || this.keptItem !== itemId || !this.inUse(this.keptId)) return null;
    this.keptShown = true;
    this.notify();
    return this.keptId;
  }

  /** Back to the background instead of closing it. False for any other window. */
  hideKept(id: number): boolean {
    if (id !== this.keptId || !this.inUse(id)) return false;
    this.keptShown = false;
    this.notify();
    return true;
  }

  private isHidden(id: number): boolean {
    return id === this.keptId && !this.keptShown;
  }

  /** Hears about the window in the background, which `subscribe` leaves out while it is hidden. */
  subscribeKept(listener: () => void): () => void {
    this.keptListeners.add(listener);
    return () => this.keptListeners.delete(listener);
  }

  /**
   * 0x6E — open or re-describe. The same id arriving again REPLACES the
   * window in place: that's how the up-arrow (0x88) and opening a nested
   * container reuse the parent's window server-side.
   * Canary also describes both windows once more after every move. When that (`again`) says nothing new, the window and its things
   * stay the same ones, so that what waits for one of them still finds it. Another bag may look the same.
   */
  open(event: ContainerOpenEvent, again = false): void {
    if (event.field) {
      // The server can even take the number of the hidden quiver for a field.
      if (this.keptId === event.containerId) this.keptId = null;
      event = { ...event, name: 'On the ground' };
    }
    this.pendingOpenIds.delete(event.containerId);
    const asked = event.field ? undefined : this.asked.get(event.containerId);
    // Answers come in order: a window described again before the close is answered still goes.
    if (asked) this.closingIds.delete(event.containerId);
    this.asked.delete(event.containerId);
    const before = this.containers.get(event.containerId), from = before ?? (asked || event.field ? undefined : this.recalled(event));
    const fromWornSlot = asked && asked.expiresAt > Date.now() ? asked.fromWornSlot : from?.fromWornSlot;
    const other = this.others.get(event.containerId), awaited = !!other && other.expiresAt > Date.now();
    // Described `again` while another bag is awaited, it can be either of the two.
    let onFloor = awaited ? again ? undefined : other.onFloor.shift() : asked && asked.expiresAt > Date.now() ? asked.onFloor : from?.onFloor;
    if (event.field || onFloor?.deep && !event.hasParent) onFloor = undefined; // It is not where it was opened any more.
    if (onFloor?.deep === 0) onFloor = { ...onFloor, outermost: event.containerItemId };
    const hasParent = event.hasParent && onFloor?.deep !== 0;
    if (other && (!awaited || !other.onFloor.length)) this.others.delete(event.containerId);
    if (again && !asked && !awaited && before && saysTheSame(before, event, hasParent)) {
      this.notify(event.containerId);
      return;
    }
    const window: OpenContainer = {
      id: event.containerId,
      itemId: event.containerItemId,
      name: event.name,
      capacity: event.capacity,
      hasParent,
      serverSaysParent: event.hasParent,
      ...(onFloor ? { onFloor } : {}),
      items: [...event.items],
      ...(event.field ? { field: true, fromWornSlot: false } : fromWornSlot === undefined ? {} : { fromWornSlot }),
    };
    this.containers.set(event.containerId, window);
    // Not the last answer yet, so this one goes too.
    const until = before && this.others.has(event.containerId) ? this.replaced.get(before) : undefined;
    if (until !== undefined) this.replaced.set(window, until);
    this.notify(event.containerId, asked ? window : undefined, asked?.source);
  }

  /** 0x6F. Unknown ids are ignored (close echo can race a re-open). */
  close(id: number): void {
    this.pendingOpenIds.delete(id);
    this.asked.delete(id);
    this.others.delete(id);
    const requested = this.closingIds.delete(id), closed = this.containers.get(id);
    if (!closed) return;
    const kept = id === this.keptId, hidden = this.isHidden(id);
    this.containers.delete(id);
    // A bag that is open already closes when it is used: then this is the answer, and no other bag comes in the window it was used in.
    if (!requested) for (const [window, { bag, onFloor }] of this.others) {
      if (bag !== closed.itemId || onFloor.length > 1) continue;
      this.others.delete(window);
      this.replaced.delete(this.containers.get(window)!);
    }
    // First free, then told: whoever hears of it may ask for the next one at once.
    if (kept) { this.keptId = null; this.keptShown = false; }
    if (!hidden) this.notify();
    if (kept) for (const listener of this.keptListeners) listener();
  }

  /** 0x70 — no slot on the wire: the server prepends at slot 0. */
  addItem(id: number, item: MapTileItem): void {
    const container = this.containers.get(id);
    if (!container) return;
    container.items.unshift(item);
    this.notify(id);
  }

  /** 0x71. Out-of-range slots are dropped rather than corrupting state. */
  updateItem(id: number, slot: number, item: MapTileItem): void {
    const container = this.containers.get(id);
    if (!container || slot < 0 || slot >= container.items.length) return;
    container.items[slot] = item;
    this.notify(id);
  }

  /** 0x72. */
  removeItem(id: number, slot: number): void {
    const container = this.containers.get(id);
    if (!container || slot < 0 || slot >= container.items.length) return;
    container.items.splice(slot, 1);
    this.notify(id);
  }

  /**
   * The window id to put in 0x82's index byte when opening a container:
   * first free id, reserved until the matching 0x6E arrives. With all 16
   * in use, reuse 0 — the server overwrites that window in place and
   * re-sends 0x6E for it.
   *
   * `fromWornSlot` says that the request uses the worn backpack. Using an
   * open container closes it, so nobody may use the backpack just to find
   * its window (#800): the window that answers this request carries the mark.
   * `from`: where the container lies that is opened.
   */
  nextFreeId(exclusive = false, fromWornSlot = false, from?: WirePosition, source?: MapTileItem): number | null {
    this.prunePendingOpenIds();
    const onFloor = from && this.onFloorAt(from);
    const expiresAt = Date.now() + (exclusive ? EXCLUSIVE_OPEN_TTL_MS : PENDING_OPEN_TTL_MS);
    for (let id = 0; id <= MAX_CONTAINER_ID; id++) {
      if (!this.containers.has(id) && !this.pendingOpenIds.has(id)) {
        if (id === this.keptId) this.keptId = null; // Never answered: free for anyone.
        this.pendingOpenIds.set(id, expiresAt);
        this.asked.set(id, { fromWornSlot, onFloor, expiresAt, source });
        return id;
      }
    }
    if (!exclusive) {
      // Pointer opens traditionally replace the first occupied window. Do
      // not reuse an id while a controller request still awaits its reply.
      for (let id = 0; id <= MAX_CONTAINER_ID; id++) {
        if (id !== this.keptId && this.containers.has(id) && !this.pendingOpenIds.has(id)) {
          this.asked.set(id, { fromWornSlot, onFloor, expiresAt, source });
          this.expect(id, onFloor);
          return id;
        }
      }
    }
    return null;
  }

  /** Session teardown — drop all windows without notifying. */
  clear(): void {
    this.containers.clear();
    this.pendingOpenIds.clear();
    this.asked.clear();
    this.others.clear();
    this.closingIds.clear();
    this.keptId = null;
    this.keptShown = false;
  }

  /**
   * Call when a close for this window is sent. Until the server answers the
   * window is still listed, but nobody should build on it: it is about to go,
   * and no longer `shown` (#891).
   */
  markClosing(id: number): void {
    if (!this.containers.has(id) || this.closingIds.has(id)) return;
    this.closingIds.add(id);
    this.asked.delete(id); // Asked before the close: that answer goes with the window.
    this.notify(id);
  }

  /** Call when a request is sent that shows another bag in this window: the one around it, or one `inside` it, of the kind `bag`. That bag may look the same, and is not. */
  awaitOther(id: number, inside = false, bag?: number): void {
    const waiting = this.expected(id), now = waiting.length ? waiting[waiting.length - 1] : this.containers.get(id)?.onFloor;
    this.expect(id, now && (inside || now.deep > 0) ? { ...now, deep: now.deep + (inside ? 1 : -1) } : undefined);
    const other = this.others.get(id);
    if (other) other.bag = bag;
  }

  private expect(id: number, onFloor: OnFloor | undefined): void {
    const window = this.containers.get(id);
    if (!window) return;
    const waiting = this.expected(id), steps = [window.onFloor, ...waiting, onFloor];
    // One that is never answered puts all the later ones off by one. Only Up after Up is certain then.
    const certain = !waiting.length || steps.every((step, at) => step && (at === 0 || step.deep < steps[at - 1]!.deep));
    this.replaced.set(window, Date.now() + REPLACED_MS);
    this.others.set(id, { onFloor: [...waiting, onFloor].map(step => certain ? step : undefined), expiresAt: Date.now() + EXCLUSIVE_OPEN_TTL_MS });
  }

  /** The `onFloor` of each bag that is still to come in this window. */
  private expected(id: number): (OnFloor | undefined)[] {
    const other = this.others.get(id);
    return other && other.expiresAt > Date.now() ? other.onFloor : [];
  }

  /** The `onFloor` of a container that lies here. */
  private onFloorAt(place: WirePosition): OnFloor | undefined {
    if (place.x !== 0xffff) return { deep: 0, tile: { x: place.x, y: place.y, z: place.z } };
    const slot = containerSlotOf(place), around = slot ? this.containers.get(slot.id)?.onFloor : undefined;
    return around && { ...around, deep: around.deep + 1 };
  }

  /** Call when a thing is taken off the floor: it can lie in a bag from now on, with its window and those of the bags in it still open, or on their way. */
  tookOffFloor(itemId: number, tile: WirePosition): void {
    // It can have been pushed since it was opened, so its kind says more than its tile.
    const gone = (it: OnFloor | undefined): boolean => !!it && (it.outermost === undefined
      ? it.tile.x === tile.x && it.tile.y === tile.y && it.tile.z === tile.z : it.outermost === itemId);
    for (const asked of this.asked.values()) if (gone(asked.onFloor)) delete asked.onFloor;
    for (const other of this.others.values()) other.onFloor = other.onFloor.map(it => gone(it) ? undefined : it);
    for (const window of this.containers.values()) {
      if (!gone(window.onFloor)) continue;
      delete window.onFloor;
      window.hasParent = window.serverSaysParent ?? window.hasParent;
      this.notify(window.id);
    }
  }

  /** Whether another bag was asked for in this window, and has not come yet. */
  isReplaced(window: OpenContainer): boolean {
    return (this.replaced.get(window) ?? 0) > Date.now();
  }

  /** The server refused something that was no move, so maybe no other bag comes. */
  refused(): void {
    this.replaced = new WeakMap();
    for (const other of this.others.values()) other.onFloor.fill(undefined);
  }

  /** Open, or asked for and not answered yet. */
  inUse(id: number): boolean {
    this.prunePendingOpenIds();
    return this.containers.has(id) || this.pendingOpenIds.has(id);
  }

  isClosing(id: number): boolean {
    return this.closingIds.has(id);
  }

  /** Only a reply to a request for a window supplies `opened`. */
  subscribe(listener: (opened?: OpenContainer, source?: MapTileItem) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A change of a hidden window is news only for who keeps it. */
  private notify(id?: number, opened?: OpenContainer, source?: MapTileItem): void {
    if (id !== undefined && id === this.keptId) for (const listener of this.keptListeners) listener();
    if (id !== undefined && this.isHidden(id)) return;
    for (const listener of this.listeners) listener(opened, source);
  }

  private prunePendingOpenIds(): void {
    const now = Date.now();
    for (const [id, expiresAt] of this.pendingOpenIds) {
      if (expiresAt <= now) this.pendingOpenIds.delete(id);
    }
  }
}
