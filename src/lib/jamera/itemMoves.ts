import { debugConsole } from '../debugConsole';
import type { MapTileItem } from '../net/common/types';
import type { ThingRef } from './interactions';

/** So long the next move waits for the answer to the one before: a late answer must not meet a new move. */
const ANSWER_MS = 8000;

/** Sends the move from where the thing lies now. False when it cannot go, or the packet did not leave. */
export type SendMove = (from: ThingRef) => boolean;

export interface ItemMoves {
  /** False when the thing lies nowhere any more. One that is on its way already is not moved twice. */
  move(item: Readonly<MapTileItem>, send: SendMove): boolean;
  /** Something changed in a bag or on the player. */
  follow(): void;
  /** Refused, or no answer: then nobody knows what lies where, so the rest waits for the player. */
  stop(): void;
}

/**
 * Moves things out of bags and off the player one at a time: one that goes moves the others up, so the place of the next
 * is only certain after the answer. Every change makes a new item, so what is still the same item is untouched.
 */
export function createItemMoves(placeOf: (item: Readonly<MapTileItem>) => ThingRef | null): ItemMoves {
  let waiting: { item: Readonly<MapTileItem>; send: SendMove }[] = [];
  /** Runs while the first one is under way. */
  let answer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    waiting = [];
    clearTimeout(answer);
    answer = undefined;
  };
  const next = (): void => {
    clearTimeout(answer);
    answer = undefined;
    while (waiting.length) {
      const { item, send } = waiting[0], from = placeOf(item);
      let sent = false;
      try { sent = from !== null && send(from); } catch (e) {
        debugConsole?.warn('[jamera] item move failed:', e instanceof Error ? e.message : e);
      }
      if (sent) { answer = setTimeout(stop, ANSWER_MS); return; }
      waiting.shift();
    }
  };
  return {
    move(item, send) {
      if (!placeOf(item)) return false;
      if (waiting.some(one => one.item === item)) return true;
      waiting.push({ item, send });
      if (waiting.length === 1) next();
      return true;
    },
    follow() {
      const first = waiting[0];
      waiting = waiting.filter(({ item }) => placeOf(item) !== null);
      if (waiting[0] !== first) next();
    },
    stop,
  };
}
