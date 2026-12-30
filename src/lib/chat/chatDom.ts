import { defaults, deviceSetting, saveDeviceSetting } from '../deviceSettings';
import type { ChatMessage } from '../net/common/types';
import type { Explained, SettingsToggle } from '../settingsPane';
import '../ui/gamePanel.css';
import './serverLog.css';
import { npcTextNodes } from './npcKeywords';

export const chatLevelsSetting: Explained<SettingsToggle> = {
  kind: 'toggle', section: 'Display', group: 'Map and chat', defaultValue: defaults.chatLevels, label: 'Levels in chat',
  hint: 'Show each player’s level after their name when the server sends it.',
  get: () => deviceSetting('chatLevels'),
  set(on) {
    saveDeviceSetting('chatLevels', on);
    // The small chat can stay open under Settings. Longer lines can push the newest one out of view.
    const log = document.querySelector<HTMLElement>('.quick-chat.open .quick-chat-messages');
    const atEnd = log !== null && log.scrollHeight <= log.scrollTop + log.clientHeight + 1;
    for (const level of document.querySelectorAll<HTMLElement>('.sender-level')) level.hidden = !on;
    if (atEnd) log.scrollTop = log.scrollHeight;
  },
};

/** Who can read it, as Tibia says it by colour: what others say to the player alone, and what the player says to one of them. */
function colour(msg: ChatMessage): string {
  if (msg.fromNpc) return ' npc';
  if (msg.messageType === 'privateFrom') return ' private';
  // What was said to the NPCs alone has no place in the world.
  return msg.messageType === 'privateTo' || msg.own && msg.messageType === 'say' && !msg.position ? ' mine' : '';
}

/** Build a message row with textContent only — sender/text are untrusted. */
export function buildMessageRow(msg: ChatMessage, className = 'msg'): HTMLElement {
  if (msg.system && className === 'msg') {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'msg system';
    const date = new Date(msg.timestamp);
    const digits = (n: number) => String(n).padStart(2, '0');
    row.append(makeSpan('timestamp', digits(date.getHours()) + ':' + digits(date.getMinutes())), makeSpan('text', msg.text));
    row.setAttribute('aria-expanded', 'false');
    row.addEventListener('click', () => {
      const expand = row.getAttribute('aria-expanded') === 'false';
      row.setAttribute('aria-expanded', String(expand));
      if (expand) row.scrollIntoView({ block: 'nearest' });
    });
    return row;
  }
  const div = document.createElement('div');
  div.className = className + (msg.system ? ' system' : colour(msg));
  const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const text = makeSpan('text', msg.text);
  if (msg.fromNpc) text.replaceChildren(...npcTextNodes(msg.text));
  div.append(makeSpan('timestamp', time));
  if (!msg.system) {
    const sender = makeSpan('sender', msg.senderName);
    if (msg.senderName && msg.level) {
      const level = makeSpan('sender-level', ` [${msg.level}]`);
      level.hidden = !chatLevelsSetting.get();
      sender.append(level);
    }
    sender.append(': ');
    div.append(sender);
  }
  div.append(text);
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
