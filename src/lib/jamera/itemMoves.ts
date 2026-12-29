import { debugConsole } from '../debugConsole';
import type { MapTileItem } from '../net/common/types';
import type { ThingRef } from './interactions';

/**
 * So long the next move waits for the answer to the one before: a late answer must not meet a new move.
 * Then the rest is given up and the player is told, on purpose: nothing moves by itself so long after a tap.
 */
const ANSWER_MS = 8000;
/** The server first says what left a place, then what came to another one: only after both the places are certain. */
const SETTLE_MS = 20;
/** A use can empty a pile, and then the others move up. Nothing says so when it did not, so a move waits this long at most. */
const USE_MS = 500;

/** Sends the move from where the thing lies now. False when it cannot go, or the packet did not leave. */
export type SendMove = (from: ThingRef) => boolean;

/**
 * Where a thing lies that is not carried, as on the floor. `now`: null also when the server would take another one there.
 * `isThere`: the move has not had its answer yet.
 */
export interface ItemPlace { now(): ThingRef | null; isThere(): boolean }

export interface ItemMoves {
  /** One that is on its way already is not moved twice. `place`: for a thing that is not carried. */
  move(item: Readonly<MapTileItem>, send: SendMove, place?: ItemPlace): void;
  /** Any other use of the thing: at once, or after what is under way, from where it lies then. A move after it waits a moment. */
  use(item: Readonly<MapTileItem>, run: (from: ThingRef) => void): void;
  /** Something carried was used in another way. */
  noteUse(): void;
  /** Closing the source windows must wait for the last queued packet. */
  whenSent(run: () => void): void;
  /** Something changed in a bag or on the player. */
  follow(): void;
  /** Something changed elsewhere, as on the floor. False once nothing is under way. */
  look(): boolean;
  /** Refused, or no answer: then nobody knows what lies where, so the rest waits for the player. Says whether a move was under way. */
  stop(): boolean;
}

/**
 * Moves things out of bags and off the player one at a time: one that goes moves the others up, so the place of the next
 * is only certain after the answer. Every change makes a new item, so what is still the same item is untouched.
 * `placeOf`: null also when the server would no longer find it there. `isThere`: it has not left yet, not even with its window.
 * The server answers in order, so only what is no longer there has had its answer.
 * `lost`: something that was to be moved or used is gone, or has nowhere to go.
 */
export function createItemMoves(
  placeOf: (item: Readonly<MapTileItem>) => ThingRef | null, isThere: (item: Readonly<MapTileItem>) => boolean, lost: () => void,
): ItemMoves {
  let waiting: { item: Readonly<MapTileItem>; send: SendMove; answered: boolean; place: ItemPlace }[] = [];
  /** The first one of `waiting`, once it is sent. */
  let underWay: typeof waiting[number] | null = null;
  /** Runs until the answer, and after it until the next one may go. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A move does not go before this: the last use may still change something. */
  let settled = 0;
  let after: (() => void)[] = [];
  const finish = () => {
    if (waiting.length > (underWay ? 1 : 0)) return;
    const runs = after;
    after = [];
    for (const run of runs) run();
  };
  const stop = (): boolean => {
    const moving = underWay !== null;
    waiting = [];
    underWay = null;
    settled = 0;
    clearTimeout(timer);
    timer = undefined;
    finish();
    return moving;
  };
  const noAnswer = (): void => {
    const others = waiting.length > 1;
    stop();
    if (others) lost();
  };
  const next = (): void => {
    timer = undefined;
    let failed = false;
    while (waiting.length && !underWay) {
      const { send, answered, place } = waiting[0], early = settled - performance.now();
      if (answered && early > 0) {
        timer = setTimeout(next, early);
        break;
      }
      const from = place.now();
      let sent = false;
      try { sent = from !== null && send(from); } catch (e) {
        debugConsole?.warn('[jamera] item move failed:', e instanceof Error ? e.message : e);
      }
      if (sent && answered) {
        underWay = waiting[0];
        timer = setTimeout(noAnswer, ANSWER_MS);
      } else {
        waiting.shift();
        failed ||= !sent;
      }
    }
    if (failed) lost();
    finish();
  };
  const noteUse = (): void => { settled = performance.now() + USE_MS; };
  const add = (one: typeof waiting[number]): void => {
    waiting.push(one);
    if (timer === undefined) next();
  };
  const carried = (item: Readonly<MapTileItem>): ItemPlace => ({ now: () => placeOf(item), isThere: () => isThere(item) });
  const look = (): boolean => {
    if (!underWay || underWay.place.isThere()) return underWay !== null;
    underWay = null;
    waiting.shift();
    clearTimeout(timer);
    timer = setTimeout(next, SETTLE_MS);
    return false;
  };
  return {
    move(item, send, place = carried(item)) {
      if (!waiting.some(one => one.answered && one.item === item)) add({ item, send, answered: true, place });
    },
    use(item, run) { add({ item, send: from => { run(from); noteUse(); return true; }, answered: false, place: carried(item) }); },
    noteUse, look,
    whenSent(run) { after.push(run); finish(); },
    follow() {
      const soon = performance.now() + SETTLE_MS;
      if (settled > soon) {
        settled = soon;
        if (!underWay && timer !== undefined) { // A move waits for just this.
          clearTimeout(timer);
          timer = setTimeout(next, SETTLE_MS);
        }
      }
      look();
    },
    stop,
  };
}
