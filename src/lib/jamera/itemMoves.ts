import { debugConsole } from '../debugConsole';
import type { MapTileItem } from '../net/common/types';
import type { ThingRef } from './interactions';

/** So long the next move waits for the answer to the one before: a late answer must not meet a new move. */
const ANSWER_MS = 8000;
/** The server first says what left a place, then what came to another one: only after both the places are certain. */
const SETTLE_MS = 20;

/** Sends the move from where the thing lies now. False when it cannot go, or the packet did not leave. */
export type SendMove = (from: ThingRef) => boolean;

export interface ItemMoves {
  /** One that is on its way already is not moved twice. */
  move(item: Readonly<MapTileItem>, send: SendMove): void;
  /** Something changed in a bag or on the player. */
  follow(): void;
  /** Refused, or no answer: then nobody knows what lies where, so the rest waits for the player. */
  stop(): void;
}

/**
 * Moves things out of bags and off the player one at a time: one that goes moves the others up, so the place of the next
 * is only certain after the answer. Every change makes a new item, so what is still the same item is untouched.
 * `lost`: something that was to be moved is gone, or has nowhere to go.
 */
export function createItemMoves(placeOf: (item: Readonly<MapTileItem>) => ThingRef | null, lost: () => void): ItemMoves {
  let waiting: { item: Readonly<MapTileItem>; send: SendMove }[] = [];
  /** The first one of `waiting`, once it is sent. */
  let underWay: Readonly<MapTileItem> | null = null;
  /** Runs until the answer, and after it until the next one may go. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    waiting = [];
    underWay = null;
    clearTimeout(timer);
    timer = undefined;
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
      const { item, send } = waiting[0], from = placeOf(item);
      let sent = false;
      try { sent = from !== null && send(from); } catch (e) {
        debugConsole?.warn('[jamera] item move failed:', e instanceof Error ? e.message : e);
      }
      if (sent) {
        underWay = item;
        timer = setTimeout(noAnswer, ANSWER_MS);
      } else {
        waiting.shift();
        failed = true;
      }
    }
    if (failed) lost();
  };
  return {
    move(item, send) {
      if (waiting.some(one => one.item === item)) return;
      waiting.push({ item, send });
      if (timer === undefined) next();
    },
    follow() {
      if (!underWay || placeOf(underWay)) return;
      underWay = null;
      waiting.shift();
      clearTimeout(timer);
      timer = setTimeout(next, SETTLE_MS);
    },
    stop,
  };
}
