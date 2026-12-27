import type { ContainerOpenEvent, MapTileItem } from './net/common/types';

/** One open container window, mirrored from the server's packets. */
export interface OpenContainer {
  /** Window id (cid, 0–15) — the server addresses every update by it. */
  id: number;
  /** Client id of the container item itself (bag, corpse, depot…). */
  itemId: number;
  name: string;
  capacity: number;
  hasParent: boolean;
  items: MapTileItem[];
  /**
   * Whether this client asked for the window from the worn backpack or quiver: true, false,
   * or unknown when the server opened it by itself. It stays while the server
   * describes the same window again, for a bag inside it and on the way back up.
   */
  fromWornSlot?: boolean;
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

function saysTheSame(window: OpenContainer, event: ContainerOpenEvent): boolean {
  return window.itemId === event.containerItemId && window.name === event.name && window.capacity === event.capacity
    && window.hasParent === event.hasParent && window.items.length === event.items.length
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
  private asked = new Map<number, { fromWornSlot: boolean; expiresAt: number }>();
  /** How many requests for another bag in the same window (Up, a bag inside it) still wait for their answer. */
  private others = new Map<number, { count: number; expiresAt: number }>();
  /** The windows that these requests were sent for, and until when: their number belongs to the other bag already. */
  private replaced = new WeakMap<OpenContainer, number>();
  /** Windows this client asked the server to close. They stay listed until the answer. */
  private closingIds = new Set<number>();
  private listeners = new Set<() => void>();
  /** The window that stays open in the background, and whether the player looks into it now. */
  private keptId: number | null = null;
  private keptItem = 0;
  private keptShown = false;
  private keptListeners = new Set<() => void>();

  /** Open windows sorted by id — stable pane order across updates. Without the one in the background. */
  get list(): OpenContainer[] {
    return [...this.containers.values()].filter(c => !this.isHidden(c.id)).sort((a, b) => a.id - b.id);
  }

  /** The windows to draw: those of `list` that are not on their way out. */
  get shown(): OpenContainer[] {
    return this.list.filter(c => !this.isClosing(c.id));
  }

  get(id: number): OpenContainer | undefined {
    return this.containers.get(id);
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
    this.pendingOpenIds.delete(event.containerId);
    const asked = this.asked.get(event.containerId);
    // Answers come in order: a window described again before the close is answered still goes.
    if (asked) this.closingIds.delete(event.containerId);
    this.asked.delete(event.containerId);
    const fromWornSlot = asked && asked.expiresAt > Date.now() ? asked.fromWornSlot : this.containers.get(event.containerId)?.fromWornSlot;
    const before = this.containers.get(event.containerId);
    const other = this.others.get(event.containerId), awaited = !!other && other.expiresAt > Date.now();
    if (other && (!awaited || (!again && --other.count === 0))) this.others.delete(event.containerId);
    if (again && !asked && !awaited && before && saysTheSame(before, event)) {
      this.notify(event.containerId);
      return;
    }
    const window: OpenContainer = {
      id: event.containerId,
      itemId: event.containerItemId,
      name: event.name,
      capacity: event.capacity,
      hasParent: event.hasParent,
      items: [...event.items],
      ...(fromWornSlot === undefined ? {} : { fromWornSlot }),
    };
    this.containers.set(event.containerId, window);
    // Not the last answer yet, so this one goes too.
    const until = before && this.others.has(event.containerId) ? this.replaced.get(before) : undefined;
    if (until !== undefined) this.replaced.set(window, until);
    this.notify(event.containerId);
  }

  /** 0x6F. Unknown ids are ignored (close echo can race a re-open). */
  close(id: number): void {
    this.pendingOpenIds.delete(id);
    this.asked.delete(id);
    this.others.delete(id);
    this.closingIds.delete(id);
    if (!this.containers.has(id)) return;
    const kept = id === this.keptId, hidden = this.isHidden(id);
    this.containers.delete(id);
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
   */
  nextFreeId(exclusive = false, fromWornSlot = false): number | null {
    this.prunePendingOpenIds();
    const expiresAt = Date.now() + (exclusive ? EXCLUSIVE_OPEN_TTL_MS : PENDING_OPEN_TTL_MS);
    for (let id = 0; id <= MAX_CONTAINER_ID; id++) {
      if (!this.containers.has(id) && !this.pendingOpenIds.has(id)) {
        if (id === this.keptId) this.keptId = null; // Never answered: free for anyone.
        this.pendingOpenIds.set(id, expiresAt);
        this.asked.set(id, { fromWornSlot, expiresAt });
        return id;
      }
    }
    if (!exclusive) {
      // Pointer opens traditionally replace the first occupied window. Do
      // not reuse an id while a controller request still awaits its reply.
      for (let id = 0; id <= MAX_CONTAINER_ID; id++) {
        if (id !== this.keptId && this.containers.has(id) && !this.pendingOpenIds.has(id)) {
          this.asked.set(id, { fromWornSlot, expiresAt });
          this.awaitOther(id);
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

  /** Call when a request is sent that shows another bag in this window. That bag may look the same, and is not. */
  awaitOther(id: number): void {
    const window = this.containers.get(id);
    if (!window) return;
    this.replaced.set(window, Date.now() + REPLACED_MS);
    this.others.set(id, { count: (this.others.get(id)?.count ?? 0) + 1, expiresAt: Date.now() + EXCLUSIVE_OPEN_TTL_MS });
  }

  /** Whether another bag was asked for in this window, and has not come yet. */
  isReplaced(window: OpenContainer): boolean {
    return (this.replaced.get(window) ?? 0) > Date.now();
  }

  /** The server refused something that was no move, so maybe no other bag comes. */
  refused(): void {
    this.replaced = new WeakMap();
  }

  /** Open, or asked for and not answered yet. */
  inUse(id: number): boolean {
    this.prunePendingOpenIds();
    return this.containers.has(id) || this.pendingOpenIds.has(id);
  }

  isClosing(id: number): boolean {
    return this.closingIds.has(id);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A change of a hidden window is news only for who keeps it. */
  private notify(id?: number): void {
    if (id !== undefined && id === this.keptId) for (const listener of this.keptListeners) listener();
    if (id !== undefined && this.isHidden(id)) return;
    for (const listener of this.listeners) listener();
  }

  private prunePendingOpenIds(): void {
    const now = Date.now();
    for (const [id, expiresAt] of this.pendingOpenIds) {
      if (expiresAt <= now) this.pendingOpenIds.delete(id);
    }
  }
}
