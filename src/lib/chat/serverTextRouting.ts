import { isDamageLine } from '../net/common/damageText';
import type { TextMessageKind } from '../net/common/types';

/**
 * Where one server text message (0xB4) appears. Each message shows in
 * exactly one place on screen: the middle overlay or the left-hand glance
 * preview, never both (#702).
 */
export interface ServerTextRoute {
  /** Shown in the middle of the screen (game-message overlay). */
  middle: boolean;
  /** Shown in the left-hand chat preview, and counted as unread. */
  preview: boolean;
  /** Kept in the chat history (quick and full chat). */
  history: boolean;
}

const MIDDLE: ServerTextRoute = { middle: true, preview: false, history: true };
const MIDDLE_ONLY: ServerTextRoute = { middle: true, preview: false, history: false };
const HISTORY_ONLY: ServerTextRoute = { middle: false, preview: false, history: true };
const CONSOLE: ServerTextRoute = { middle: false, preview: true, history: true };

/**
 * - Messages about what the player just did or what happens to them
 *   (look results, advances, warnings, status changes) go to the middle and
 *   stay in history.
 * - Damage lines go to the history only: one comes with every hit, and in the
 *   middle they cover the fight. The number over the creature shows it.
 * - `statusSmall` is the server's cancel class ("Sorry, not possible.",
 *   "You are exhausted.", VIP log-in notices): the original client shows it
 *   only at the bottom of the game window, never in the console
 *   (const76.h MSG_STATUS_SMALL), so it stays out of the history too.
 * - Console classes are meant for the chat console only: left preview and
 *   history. Unknown classes are treated as console text so nothing is lost
 *   (the jamera server's Lua MESSAGE_STATUS_CONSOLE_BLUE is 26, outside the
 *   7.6 class range, and arrives as `unknown`).
 */
export function routeServerText(kind: TextMessageKind, text: string): ServerTextRoute {
  if (isDamageLine(kind, text)) return HISTORY_ONLY;
  switch (kind) {
    case 'warning':
    case 'eventAdvance':
    case 'eventDefault':
    case 'statusDefault':
    case 'infoDescription':
      return MIDDLE;
    case 'statusSmall':
      return MIDDLE_ONLY;
    case 'consoleYellow':
    case 'consoleLightBlue':
    case 'consoleOrange':
    case 'consoleBlue':
    case 'consoleRed':
    case 'unknown':
      return CONSOLE;
  }
}
