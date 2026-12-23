import type { ChatMessage } from '../net/common/types';
import '../ui/gamePanel.css';
import { npcTextNodes } from './npcKeywords';

/** Build a message row with textContent only — sender/text are untrusted. */
export function buildMessageRow(msg: ChatMessage, className = 'msg'): HTMLElement {
  const div = document.createElement('div');
  div.className = msg.system ? className + ' system' : className;
  const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const text = makeSpan('text', msg.text);
  if (msg.fromNpc) text.replaceChildren(...npcTextNodes(msg.text));
  div.append(makeSpan('timestamp', time), ...msg.system ? [] : [makeSpan('sender', `${msg.senderName}: `)], text);
  return div;
}

export function makeSpan(className: string, text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

/** Private messages and NPC/monster replies stay prominent in glance mode. */
export function isPersistentGlanceMessage(msg: ChatMessage): boolean {
  return (
    msg.messageType === 'privateFrom'
    || msg.messageType === 'privateRed'
    || msg.messageType === 'monsterSay'
    || msg.messageType === 'monsterYell'
  );
}
