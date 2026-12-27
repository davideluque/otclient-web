/**
 * What a player chose for a character is kept on the server, so every device shows the same (#965). The game
 * works with the browser's copy all the time and waits for nothing: without an answer everything stays as it was.
 */
import type { CharacterStoreEvent, CharacterStoreProtocol, Vocation } from './net/common/types';
import type { OutputPacket } from './net/common/OutputPacket';

/** Parts that belong together, such as the hotkeys and their presets. */
export interface KeptParts {
  /** The browser's copy of each part, '' for one that is not there. */
  read(): Record<string, string>;
  /** The server's is newer: this is the browser's copy now. */
  write(texts: Record<string, string>): void;
}

/** What the server is known to have. `sent`: on its way, and perhaps it arrived although the answer did not. */
interface Known { number: number; text: string; sent?: string }

export interface CharacterStoreOptions {
  protocol: CharacterStoreProtocol;
  send(packet: OutputPacket): void;
  /** The character is in the world: the server answers nobody before that. */
  inWorld(): boolean;
  /** The character, as an id that no other character has. */
  id: string;
  parts: readonly KeptParts[];
  onVocation(vocation: Vocation): void;
  now?: () => number;
}

const LOOK_MS = 1000;
/** A change waits until nothing else has changed for so long. */
const REST_MS = 2000;
const ANSWER_MS = 10_000, ASK_AGAIN_MS = 30_000, ASKS = 3;

/** ASCII only, whatever a player wrote. */
export const asciiJson = (value: unknown): string =>
  JSON.stringify(value).replace(/[\u007f-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

export function createCharacterStore({ protocol, send, inWorld, id, parts, onVocation, now = () => performance.now() }: CharacterStoreOptions) {
  const key = 'jamera.kept:' + id;
  let known: Record<string, Known> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    for (const [name, value] of Object.entries(saved ?? {}) as [string, Partial<Known> | null][])
      if (Number.isSafeInteger(value?.number) && typeof value?.text === 'string')
        known[name] = { number: value.number!, text: value.text, ...(typeof value.sent === 'string' && { sent: value.sent }) };
  } catch { known = {}; /* Then what the server has counts. */ }
  const remember = (): void => { try { localStorage.setItem(key, JSON.stringify(known)); } catch { /* Known until the page closes. */ } };

  let ready = false, asks = 0, askAt = -Infinity;
  /** What came since the question; it counts when all of it is there. */
  const told = new Map<string, { number: number; text: string }>();
  const onItsWay = new Map<string, number>(), refused = new Map<string, string>();
  const seen = new Map<string, { text: string; since: number }>();
  let restUntil = -Infinity;

  function settle(all: Map<string, { number: number; text: string }>): void {
    for (const group of parts) {
      const mine = group.read(), names = Object.keys(mine).filter(name => all.has(name)), theirs: Record<string, string> = {};
      const hasSome = names.some(name => all.get(name)!.number > 0);
      for (const name of names) {
        const before = known[name], { number, text } = all.get(name)!;
        known[name] = { number, text };
        const newer = before
          // A server that came back from an older copy has a lower number: it gets the browser's text again. And what
          // the browser sent before the connection broke is not news.
          ? number > before.number && text !== before.text && text !== before.sent
          // The first time here: the server's parts are all of it, also when this browser has more.
          : hasSome;
        if (newer && text !== mine[name]) theirs[name] = text;
      }
      if (Object.keys(theirs).length) group.write({ ...mine, ...theirs });
    }
    remember();
  }

  /** Sends what changed. `limit`: how many parts at once. `resting`: also what changed just now. */
  function sendChanges(limit: number, resting = false): void {
    const at = now();
    if (!ready || at < restUntil) return;
    for (const group of parts) for (const [name, text] of Object.entries(group.read())) {
      if (limit <= 0) return;
      if (seen.get(name)?.text !== text) seen.set(name, { text, since: at });
      const { number, text: theirs } = known[name] ?? { number: 0, text: '' };
      if (text === theirs || refused.get(name) === text || at - (onItsWay.get(name) ?? -Infinity) < ANSWER_MS) continue;
      if (!resting && at - seen.get(name)!.since < REST_MS) continue;
      if (text.length > protocol.maxText) { refused.set(name, text); continue; }
      known[name] = { number, text: theirs, sent: text };
      remember();
      onItsWay.set(name, at);
      send(protocol.buildPut(name, number, text));
      limit--;
    }
  }
  function look(): void {
    if (!inWorld()) return;
    if (ready) { sendChanges(1); return; }
    if (asks >= ASKS || now() < askAt) return;
    asks++;
    askAt = now() + ASK_AGAIN_MS;
    send(protocol.buildGet());
  }
  const timer = setInterval(look, LOOK_MS);

  return {
    receive(event: CharacterStoreEvent): void {
      switch (event.kind) {
        case 'part': {
          told.set(event.name, event);
          if (!ready) return;
          onItsWay.delete(event.name); // The answer to a change that was made to an older text.
          settle(new Map([[event.name, event]]));
          return;
        }
        case 'saved': {
          const part = known[event.name];
          onItsWay.delete(event.name);
          if (!part) return;
          known[event.name] = { number: event.number, text: part.sent ?? part.text };
          remember();
          return;
        }
        case 'refused': {
          const sent = known[event.name]?.sent;
          onItsWay.delete(event.name);
          if (event.wait) restUntil = now() + ANSWER_MS;
          else if (sent !== undefined) refused.set(event.name, sent);
          return;
        }
        case 'end': {
          if (!ready) {
            for (const group of parts) for (const name of Object.keys(group.read())) if (!told.has(name)) told.set(name, { number: 0, text: '' });
            settle(told);
            ready = true;
          }
          if (event.vocation) onVocation(event.vocation);
          return;
        }
        case 'vocation': if (event.vocation) onVocation(event.vocation);
      }
    },
    /** Before the character leaves: what has not rested yet goes now. */
    flush(): void { sendChanges(Infinity, true); },
    destroy(): void { clearInterval(timer); },
  };
}
export type CharacterStore = ReturnType<typeof createCharacterStore>;
