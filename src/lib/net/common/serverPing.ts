/**
 * When to ask the game server for a ping, and which of its messages is the
 * answer. The answer looks the same as the ping the server sends by itself
 * every few seconds. So the question goes out a moment after one of those,
 * and the next one is then far away. One question per server ping also keeps
 * the traffic small.
 */

/** The wait after the server's own ping, in case a second one was held up. */
const QUIET_MS = 1000;
/** Asking later than this after the server's ping could meet its next one. */
const LATEST_MS = 2000;
/** No answer after this long: the server's next ping would be taken for it. */
const GIVE_UP_MS = 3000;

export interface ServerPing {
  /** The server's ping message arrived; its last byte was number `position` of the stream. */
  heard(position: number): void;
  /** Somebody looks now: ask at once if the moment allows it. */
  soon(): void;
  stop(): void;
}

export interface ServerPingOptions {
  /** Sends the question. False when it could not be sent. */
  ask(id: number): boolean;
  answered(id: number, position: number): void;
  enabled(): boolean;
  now(): number;
}

export function createServerPing({ ask, answered, enabled, now }: ServerPingOptions): ServerPing {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;
  let asked: number | null = null;
  /** When the server last pinged by itself. Used up by a question. */
  let pingedAt = -Infinity;
  /** After a missing answer: the late answer and one ping could come in any order. */
  let ignore = 0;

  const question = (): void => {
    if (!enabled() || now() - pingedAt > LATEST_MS) return;
    pingedAt = -Infinity;
    if (!ask(nextId)) return;
    asked = nextId++;
    timer = setTimeout(() => { asked = null; ignore = 2; }, GIVE_UP_MS);
  };

  return {
    heard(position) {
      if (asked !== null) {
        clearTimeout(timer);
        answered(asked, position);
        asked = null;
      } else if (ignore > 0) {
        ignore--;
      } else {
        pingedAt = now();
        clearTimeout(timer);
        timer = setTimeout(question, QUIET_MS);
      }
    },
    soon() {
      if (asked === null && now() - pingedAt >= QUIET_MS) question();
    },
    stop() {
      clearTimeout(timer);
      asked = null;
      pingedAt = -Infinity;
      ignore = 0;
    },
  };
}
