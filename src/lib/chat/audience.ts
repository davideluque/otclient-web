import type { ChatProtocol } from '../net/common/types';
import { isLocalChannel, NPC_CHANNEL_ID, type ChatManager } from './ChatManager';

const ALOUD = 'Nearby · everyone can read this';

/** Who will read what is written now (#1093). It stands beside the field, because a colour alone tells it to few. */
export function audience(manager: ChatManager, chat: Pick<ChatProtocol, 'buildSayToNpc'>): string {
  const { activeChannel: channel, talk } = manager;
  if (!channel) return '';
  if (channel.privateWith !== undefined) return `To ${channel.privateWith} · private`;
  if (channel.id === NPC_CHANNEL_ID && chat.buildSayToNpc) {
    // All of them hear it, also those the player does not talk with: the line has no receiver.
    const names = [...new Set(talk.near)];
    if (!names.length) return 'No NPC is close enough';
    return names.length < 3 ? `To ${names.join(' and ')} · private` : 'To the NPCs near you · private';
  }
  return isLocalChannel(channel.id) ? ALOUD : `In ${channel.name} · everyone there can read this`;
}

/** The line above a field of the chat. `draw` after every change of the tab; the talk with NPCs it follows by itself. */
export function createAudienceLine(manager: ChatManager, chat: Pick<ChatProtocol, 'buildSayToNpc'>): { el: HTMLElement; draw(): void; destroy(): void } {
  const el = document.createElement('div');
  el.className = 'chat-audience';
  const draw = (): void => {
    const text = audience(manager, chat);
    if (el.textContent !== text) el.textContent = text;
  };
  draw();
  return { el, draw, destroy: manager.talk.subscribe(draw) };
}
