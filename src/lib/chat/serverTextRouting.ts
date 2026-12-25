import { isDamageLine } from '../net/common/damageText';
import type { TextMessageKind } from '../net/common/types';

/**
 * Where one server text message (0xB4) appears. All of it goes to the chat;
 * on screen each message shows in exactly one place, the notice near the
 * bottom or the left-hand glance preview, never both (#702, #773).
 */
export interface ServerTextRoute {
  /** Shown as the one short line near the bottom of the screen. */
  notice: boolean;
  /** Shown in the left-hand chat preview, and counted as unread. */
  preview: boolean;
  /** Kept in the chat history (quick and full chat). */
  history: boolean;
}

const NOTICE: ServerTextRoute = { notice: true, preview: false, history: true };
const CHAT: ServerTextRoute = { notice: false, preview: true, history: true };
const HISTORY_ONLY: ServerTextRoute = { notice: false, preview: false, history: true };

/** What fits the notice's one line on a TV. */
export const NOTICE_MAX = 52;
/** What the box can show of an important message, on a few lines. Longer texts are for the chat. */
export const IMPORTANT_MAX = 160;
/** Sign and book text the server appends to a Look (item.cpp allowDistRead). */
const READ_TEXT = /(?:You read: |\bwrote(?: on [^:\n]+)?: )/;

export function isReadText(kind: TextMessageKind, text: string): boolean {
  return kind === 'infoDescription' && READ_TEXT.test(text);
}

/** Level and skill gains, warnings and other rare news, which must not be missed (#853). */
export function isImportant(kind: TextMessageKind): boolean {
  return kind === 'warning' || kind === 'eventAdvance';
}

/**
 * The protocol made the wire class a kind; the kind decides:
 * - `warning` and `eventAdvance` are important: a notice, also on a few lines.
 * - `statusSmall` (refusals: "You are exhausted.", "There is no way.") matters
 *   now: a notice, unless too long for one line.
 * - Damage lines go to the history only: one comes with every hit, and the
 *   number over the creature shows it (#764).
 * - Sign and book text keeps its large box: the player asked to read it.
 * - Everything else is chat. So are unknown classes, so nothing is lost (the
 *   jamera server's Lua MESSAGE_STATUS_CONSOLE_BLUE is 26, outside the 7.6 range).
 */
export function routeServerText(kind: TextMessageKind, text: string): ServerTextRoute {
  if (isDamageLine(kind, text)) return HISTORY_ONLY;
  if (isReadText(kind, text)) return NOTICE;
  if (isImportant(kind)) return text.length <= IMPORTANT_MAX ? NOTICE : CHAT;
  return kind === 'statusSmall' && text.length <= NOTICE_MAX && !text.includes('\n') ? NOTICE : CHAT;
}
