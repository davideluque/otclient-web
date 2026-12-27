import type { ChatManager } from './ChatManager';
import { isBanker, npcAnswers, offersPassage } from './npcKeywords';

/** An NPC that heard nothing for this long has forgotten the player. */
const FORGOTTEN_MS = 60_000;
const CHECK_MS = 1000;
/** What starts a talk. */
const GREETING = /^(hi|hello|hey|greetings)\b/;

export interface NpcTalkHost {
  /** Does an NPC of this name stand close enough to hear the player? */
  hears(name: string): boolean;
  /** Has this NPC's shop been open? Then it trades, whatever it says. */
  hasOpenedShop(name: string): boolean;
}

/**
 * Follows what the player and an NPC say to each other and offers the answers as buttons in the small chat (#976),
 * the same words as in the controller's window. They go when the player says bye, walks away or says nothing for a minute.
 */
export function followNpcTalk(manager: ChatManager, host: NpcTalkHost): () => void {
  let npc = '', said = '', banks = false, heard: string[] = [], talkedAt = -Infinity;
  /** The talk is over: what the NPC still says, like its farewell, starts no new one. The player's next word may. */
  let over = false;
  /** Since when the answer to "trade" is there. The shop itself comes after it. */
  let tradeSince: number | null = null;
  const withoutShop = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const end = (): void => {
    clearInterval(timer);
    timer = undefined;
    npc = '';
    talkedAt = -Infinity;
    tradeSince = null;
    over = true;
    if (manager.npcContext) manager.setNpcContext(null);
  };
  const offer = (): void => {
    const words = [...npcAnswers(heard, said, host.hasOpenedShop(npc) || !withoutShop.has(npc), banks), 'bye'];
    const now = manager.npcContext;
    if (now?.npcName === npc && now.replies?.map(reply => reply.label).join('\n') === words.join('\n')) return;
    manager.setNpcContext({ npcName: npc, replies: words.map(word => ({ label: word, text: word.toLowerCase() })) });
  };
  const check = (): void => {
    if (Date.now() - talkedAt >= FORGOTTEN_MS || !host.hears(npc)) { end(); return; }
    if (tradeSince !== null && Date.now() - tradeSince >= CHECK_MS) { withoutShop.add(npc); tradeSince = null; }
    offer(); // A shop can have opened meanwhile.
  };
  const stop = manager.subscribe(message => {
    if (message.own && message.toNpc) {
      said = message.text.trim().toLowerCase();
      heard = [];
      tradeSince = null;
      if (said === 'bye' || GREETING.test(said)) end(); // After a greeting, whoever answers is the one.
      over = said === 'bye';
      talkedAt = Date.now();
      return;
    }
    const { senderName, text } = message;
    if (!message.fromNpc || over) return;
    // On 7.6 an NPC says everything aloud, to others too: then only the one the player greeted counts, and it keeps nothing going.
    if (!message.toPlayer && (Date.now() - talkedAt >= FORGOTTEN_MS || (npc ? senderName !== npc : !GREETING.test(said)))) return;
    if (senderName !== npc) { npc = senderName; heard = []; banks = false; }
    if (message.toPlayer) talkedAt = Date.now();
    heard.push(text);
    banks ||= isBanker(text);
    if (GREETING.test(said) && offersPassage(text)) withoutShop.add(npc);
    if (said === 'trade') tradeSince ??= Date.now();
    offer();
    timer ??= setInterval(check, CHECK_MS);
  });
  return () => { stop(); end(); };
}
