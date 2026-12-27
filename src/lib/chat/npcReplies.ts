import type { ChatManager } from './ChatManager';
import { isBanker, npcAnswers, offersPassage } from './npcKeywords';

/** An NPC that heard nothing for this long has forgotten the player. */
const FORGOTTEN_MS = 60_000;
const CHECK_MS = 1000;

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
  const withoutShop = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const end = (): void => {
    clearInterval(timer);
    timer = undefined;
    npc = '';
    talkedAt = -Infinity;
    if (manager.npcContext) manager.setNpcContext(null);
  };
  const stop = manager.subscribe(message => {
    if (message.own && message.toNpc) {
      said = message.text.trim().toLowerCase();
      heard = [];
      talkedAt = Date.now();
      if (said === 'bye') end();
      if (said === 'hi') npc = ''; // Whoever answers is the one.
      return;
    }
    // On 7.6 an NPC says everything aloud, to others too: then only after the player spoke.
    const { senderName, text } = message;
    if (!message.fromNpc || !message.toPlayer && (Date.now() - talkedAt >= FORGOTTEN_MS || npc && senderName !== npc)) return;
    if (senderName !== npc) { npc = senderName; heard = []; banks = false; }
    talkedAt = Date.now();
    heard.push(text);
    banks ||= isBanker(text);
    if (said === 'hi' && offersPassage(text) || said === 'trade') withoutShop.add(npc);
    const words = npcAnswers(heard, said, host.hasOpenedShop(npc) || !withoutShop.has(npc), banks);
    manager.setNpcContext({ npcName: npc, replies: [...words, 'bye'].map(word => ({ label: word, text: word.toLowerCase() })) });
    timer ??= setInterval(() => { if (Date.now() - talkedAt >= FORGOTTEN_MS || !host.hears(npc)) end(); }, CHECK_MS);
  });
  return () => { stop(); end(); };
}
