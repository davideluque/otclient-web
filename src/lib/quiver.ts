import type { ContainerManager } from './containers';
import type { MapTileItem } from './net/common/types';
import { serverAmmunition, serverQuivers } from './serverItems';

/** The hand a quiver is worn in, and where arrows lie without one. */
export const QUIVER_SLOT = 5;
const AMMUNITION_SLOT = 10;
/** A new session first closes the windows of the last one (leftoverContainers.ts). */
const START_MS = 1000;
/** No answer by then: using a quiver that was still open on the server closed it, so ask again. */
const ANSWER_MS = 3000;
/** A server that keeps closing it is not asked without end. */
const MOST_PER_MINUTE = 4;

export interface QuiverHost {
  containers: ContainerManager;
  worn(slot: number): Readonly<MapTileItem> | undefined;
  subscribeWorn(listener: () => void): () => void;
  /** Uses the worn quiver, to open in window `id`. */
  open(item: Readonly<MapTileItem>, id: number): void;
  close(id: number): void;
  /** Arrows and bolts left, or null without a quiver. */
  changed(left: number | null): void;
  /** The last one was used up. */
  empty(): void;
}

/**
 * On some servers arrows are carried in a quiver, a small container in the
 * right hand (#885). The server tells how many are left only while its window
 * is open. So it is opened in the background and stays open, without being shown.
 */
export function bindQuiver(host: QuiverHost, quivers = serverQuivers(), ammunition = serverAmmunition()) {
  const { containers } = host;
  let left: number | null = null;
  let started = false, waiting = false;
  let asked: number[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function report(now: number | null): void {
    if (now === left) return;
    const usedUp = now === 0 && left !== null;
    left = now;
    host.changed(now);
    if (usedUp) host.empty();
  }
  function wait(ms: number): void {
    clearTimeout(timer);
    waiting = true;
    timer = setTimeout(() => { waiting = false; started = true; update(); }, ms);
  }
  function update(): void {
    const item = host.worn(QUIVER_SLOT);
    const open = containers.kept;
    const worn = item && quivers.includes(item.id) ? item : null;
    // Taken off, or changed for another one: this window is not the worn quiver's any more.
    if (open && (!worn || open.itemId !== worn.id || open.hasParent)) {
      if (!containers.isClosing(open.id)) host.close(open.id);
      report(null);
      return;
    }
    if (!worn) { report(null); return; }
    if (open) {
      report(open.items.reduce((sum, { count }) => sum + Math.max(1, count ?? 1), 0));
      return;
    }
    // The server opens the windows of the last session by itself after a login.
    // Or the player was faster than this. One that lies somewhere else is not the worn one.
    const again = containers.list.find(c => c.itemId === worn.id && !c.hasParent && c.fromWornSlot !== false && !containers.isClosing(c.id));
    if (again) { containers.keep(again.id); return; }
    if (!started || waiting) return;
    if (containers.awaitingWorn) { wait(500); return; } // Perhaps the quiver: using it twice would close it.
    const now = Date.now();
    asked = asked.filter(at => now - at < 60_000);
    if (asked.length >= MOST_PER_MINUTE) { wait(60_000 - (now - asked[0])); return; }
    const id = containers.askKept(worn.id);
    if (id === null) return;
    asked.push(now);
    wait(ANSWER_MS);
    host.open(worn, id);
  }

  const stops = quivers.length === 0 ? [] : [containers.subscribe(update), containers.subscribeKept(update), host.subscribeWorn(update)];
  if (stops.length) wait(START_MS);

  return {
    isQuiver: (id: number): boolean => quivers.includes(id),
    /** Where an item is worn: a quiver in the right hand, and arrows in the worn quiver. */
    wornIn(id: number, slot: number | null): number | null {
      if (quivers.includes(id)) return QUIVER_SLOT;
      const isAmmunition = slot === AMMUNITION_SLOT || ammunition.includes(id);
      return isAmmunition && quivers.includes(host.worn(QUIVER_SLOT)?.id ?? 0) ? QUIVER_SLOT : slot;
    },
    destroy(): void {
      clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}
export type QuiverHandle = ReturnType<typeof bindQuiver>;
