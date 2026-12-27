import { isDamageLine } from '../net/common/damageText';
import type { TextMessageKind } from '../net/common/types';

/**
 * Where one server text message (0xB4) appears. All of it goes to the chat;
 * on screen each message shows in exactly one place, over the game or in the
 * left-hand glance preview, never both (#702, #773).
 */
export interface ServerTextRoute {
  /** Shown over the game, in the place for this kind of message. */
  notice: boolean;
  /** Shown in the left-hand chat preview, and counted as unread. */
  preview: boolean;
  /** Kept in the chat history (quick and full chat). */
  history: boolean;
}

const NOTICE: ServerTextRoute = { notice: true, preview: false, history: true };
const CHAT: ServerTextRoute = { notice: false, preview: true, history: true };
const HISTORY_ONLY: ServerTextRoute = { notice: false, preview: false, history: true };

/** A whole page of news stays in the chat. */
export const IMPORTANT_MAX = 160;
/** The answer to a Look, also with the text of a sign or book in it (item.cpp allowDistRead). Loot has the same class. */
const LOOK_TEXT = /^You see |You read: |\bwrote(?: on [^:\n]+)?: /;

export function isLookText(kind: TextMessageKind, text: string): boolean {
  return kind === 'infoDescription' && LOOK_TEXT.test(text);
}

/** Level and skill gains, warnings and other rare news, which must not be missed (#853). */
export function isImportant(kind: TextMessageKind): boolean {
  return kind === 'warning' || kind === 'eventAdvance';
}

/** Both protocols send looks and loot as descriptions. Damage already has a number over the creature. */
export function routeServerText(kind: TextMessageKind, text: string): ServerTextRoute {
  if (isDamageLine(kind, text)) return HISTORY_ONLY;
  if (kind === 'infoDescription' || kind === 'statusSmall' || kind === 'statusDefault') return NOTICE;
  if (isImportant(kind) && text.length <= IMPORTANT_MAX) return NOTICE;
  return CHAT;
}
