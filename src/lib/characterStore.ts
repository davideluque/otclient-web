/**
 * What a player chose for a character is kept on the server, so every device shows the same (#965). The game
 * works with the browser's copy all the time and waits for nothing: without an answer everything stays as it was.
 */
import type { CharacterStoreEvent, CharacterStoreProtocol, Vocation } from './net/common/types';
import type { OutputPacket } from './net/common/OutputPacket';

/** Parts that belong together, such as the hotkeys and their presets: they are always taken over as a whole. */
export interface KeptParts {
  /** The browser's copy of each part, '' for one that is not there. They are sent in this order. */
  read(): Record<string, string>;
  /** The server's is newer: this is the browser's copy now. */
  write(texts: Record<string, string>): void;
  /** The part that is sent last. Without it the server has not got all of them, and the browser has nothing to send. */
  last?: string;
  /** Neither copy is thrown away: `write` adds the server's to the browser's, and the two together go back. */
  joins?: boolean;
  /** What to tell the player about a part that is too long for the server, where that can happen. */
  tooLong?: string;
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
  onFood(seconds: number): void;
  notice(text: string): void;
  now?: () => number;
}

const LOOK_MS = 1000;
/** A change waits until nothing else has changed for so long. */
const REST_MS = 2000;
const ANSWER_MS = 10_000, ASK_AGAIN_MS = 30_000, ASKS = 3;
/** One character is in the game once, so this hardly happens. It must never go round in circles. */
const CONFLICTS = 5;

/** ASCII only, whatever a player wrote. */
export const asciiJson = (value: unknown): string =>
  JSON.stringify(value).replace(/[\u007f-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

export function createCharacterStore({ protocol, send, inWorld, id, parts, onVocation, onFood, notice, now = () => performance.now() }: CharacterStoreOptions) {
  const key = 'jamera.kept:' + id;
  let known: Record<string, Known> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    for (const [name, value] of Object.entries(saved ?? {}) as [string, Partial<Known> | null][])
      if (Number.isSafeInteger(value?.number) && typeof value?.text === 'string')
        known[name] = { number: value.number!, text: value.text, ...(typeof value.sent === 'string' && { sent: value.sent }) };
  } catch { known = {}; /* Then what the server has counts. */ }

  /** `off`: for the rest of this session everything stays as it is on both sides. */
  let state: 'asking' | 'ready' | 'off' = 'asking';
  let asks = 0, conflicts = 0, askAt = -Infinity, restUntil = -Infinity;
  /** What came since the question; it counts when all of it is there. */
  const told = new Map<string, { number: number; text: string }>();
  const onItsWay = new Map<string, number>(), refused = new Map<string, string>();
  const seen = new Map<string, { text: string; since: number }>();
  /** Without a memory of what the server has, the next login could take an old copy for a new one. */
  function remember(): void {
    try { localStorage.setItem(key, JSON.stringify(known)); } catch { state = 'off'; }
  }

  /** All parts of the server are there: a missing one is not there. */
  function settle(): void {
    for (const group of parts) {
      const mine = group.read(), names = Object.keys(mine);
      const theirs = Object.fromEntries(names.map(name => [name, told.get(name)?.text ?? '']));
      // Joining loses nothing, so it needs no news: the browser can have lost its copy and still know the number.
      const newer = group.joins ? names.some(name => !!theirs[name]) : (!group.last || !!theirs[group.last]) && names.some(name => {
        const before = known[name], { number, text } = told.get(name) ?? { number: 0, text: '' };
        return before
          // A server that came back from an older copy has a lower number: it gets the browser's text again. And what
          // the browser sent before the connection broke is not news.
          ? number > before.number && text !== before.text && text !== before.sent
          // The first time here: the server's count.
          : number > 0;
      });
      // Never a mix of the two: another device can have removed the first of three presets, and then all have moved.
      if (newer && names.some(name => theirs[name] !== mine[name])) {
        group.write(theirs);
        const now = group.read();
        // It could not be saved or read here. Sending the browser's copy now would destroy the server's.
        if (!group.joins && names.some(name => theirs[name] !== mine[name] && now[name] === mine[name])) { state = 'off'; return; }
      }
      for (const name of names) known[name] = { number: told.get(name)?.number ?? 0, text: theirs[name] };
    }
    state = 'ready';
    remember();
  }

  /** Sends what changed. `limit`: how many parts at once. `resting`: also what changed just now. */
  function sendChanges(limit: number, resting = false): void {
    const at = now();
    if (state !== 'ready' || at < restUntil) return;
    for (const group of parts) {
      const mine = group.read();
      if (!group.last || mine[group.last]) for (const [name, text] of Object.entries(mine)) if (limit > 0 && sendChange(group, name, text, at, resting)) limit--;
    }
  }
  /** Whether it went. */
  function sendChange(group: KeptParts, name: string, text: string, at: number, resting: boolean): boolean {
    if (seen.get(name)?.text !== text) seen.set(name, { text, since: at });
    const { number, text: theirs } = known[name];
    if (text === theirs || refused.get(name) === text || onItsWay.has(name)) return false;
    if (!resting && at - seen.get(name)!.since < REST_MS) return false;
    if (text.length > protocol.maxText) { refused.set(name, text); if (group.tooLong) notice(group.tooLong); return false; }
    known[name] = { number, text: theirs, sent: text };
    remember();
    onItsWay.set(name, at);
    send(protocol.buildPut(name, number, text));
    return true;
  }
  function ask(): void {
    asks++;
    askAt = now() + ASK_AGAIN_MS;
    told.clear();
    onItsWay.clear();
    send(protocol.buildGet());
  }
  function look(): void {
    if (state === 'off' || !inWorld()) return;
    // An answer that does not come leaves open what the server has: only asking tells.
    if (state === 'ready' && [...onItsWay.values()].some(since => now() - since >= ANSWER_MS)) { state = 'asking'; askAt = -Infinity; }
    if (state === 'ready') sendChanges(1);
    else if (asks < ASKS && now() >= askAt) ask();
  }
  const timer = setInterval(look, LOOK_MS);

  return {
    receive(event: CharacterStoreEvent): void {
      switch (event.kind) {
        case 'part':
          if (state === 'asking') told.set(event.name, event);
          // The change was made to an older text. What else is new there?
          else if (state === 'ready') { state = ++conflicts > CONFLICTS ? 'off' : 'asking'; if (state === 'asking') ask(); }
          return;
        case 'saved': {
          const part = known[event.name];
          onItsWay.delete(event.name);
          if (part?.sent === undefined) return;
          known[event.name] = { number: event.number, text: part.sent };
          remember();
          return;
        }
        case 'refused': {
          const part = known[event.name], sent = part?.sent;
          onItsWay.delete(event.name);
          if (event.wait) restUntil = now() + ANSWER_MS;
          else if (sent !== undefined) refused.set(event.name, sent);
          // It never arrived. The same text on the server later is another device's.
          if (sent !== undefined) { known[event.name] = { number: part.number, text: part.text }; remember(); }
          return;
        }
        case 'food': onFood(event.seconds); return;
        case 'end':
          if (state === 'asking') { asks = 0; settle(); }
          if (event.vocation) onVocation(event.vocation);
          return;
        case 'vocation': if (event.vocation) onVocation(event.vocation);
      }
    },
    /** Before the character leaves: what has not rested yet goes now. */
    flush(): void { sendChanges(Infinity, true); },
    destroy(): void { clearInterval(timer); },
  };
}
export type CharacterStore = ReturnType<typeof createCharacterStore>;
