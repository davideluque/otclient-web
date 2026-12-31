import type { ChatProtocol } from '../net/common/types';
import { speechCommand } from './ChatUI';
import { isGreeting } from './npcTalk';
import { padInput } from '../ui/gamePanel';
import { isLocalChannel, NPC_CHANNEL_ID, type ChatManager } from './ChatManager';

const ALOUD = 'Nearby · everyone can read this';

/** Who will read what is written now (#1093). It stands beside the field, because a colour alone tells it to few. */
export function audience(manager: ChatManager, chat: Pick<ChatProtocol, 'buildSayToNpc'>, text = ''): string {
  const { activeChannel: channel, talk } = manager;
  if (!channel) return '';
  if (channel.joining) return `Joining ${channel.name}…`;
  if (!padInput()) {
    const command = speechCommand(text.trim());
    if (command) return 'recipientName' in command ? `To ${command.recipientName}` : 'Nearby';
    if (channel.privateWith !== undefined) return `To ${channel.privateWith}`;
    if (channel.id === NPC_CHANNEL_ID) return chat.buildSayToNpc ? 'To NPC' : 'To NPC · aloud';
    if (isLocalChannel(channel.id) && chat.buildSayToNpc && isGreeting(text) && talk.partners.length) return 'To NPC';
    return isLocalChannel(channel.id) ? 'Nearby' : channel.name;
  }
  if (channel.privateWith !== undefined) return `To ${channel.privateWith} · private`;
  if (channel.id === NPC_CHANNEL_ID && chat.buildSayToNpc) {
    // All of them hear it, also those the player does not talk with: the line has no receiver.
    const names = [...new Set(talk.near)];
    if (!names.length) return 'No NPC is close enough';
    return names.length < 3 ? `To ${names.join(' and ')} · private` : 'To the NPCs near you · private';
  }
  return isLocalChannel(channel.id) ? ALOUD : `In ${channel.name} · everyone there can read this`;
}

/** Draw beside the field after a change of tab or draft. Follow the talk with NPCs too. */
export function createAudienceLine(manager: ChatManager, chat: Pick<ChatProtocol, 'buildSayToNpc'>, field: HTMLInputElement): { el: HTMLElement; draw(): void; destroy(): void } {
  const el = document.createElement('div');
  el.className = 'chat-audience';
  const draw = (): void => {
    const text = audience(manager, chat, field.value);
    if (el.textContent !== text) el.textContent = text;
  };
  draw();
  return { el, draw, destroy: manager.talk.subscribe(draw) };
}
