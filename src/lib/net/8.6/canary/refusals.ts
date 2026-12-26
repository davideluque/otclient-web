import type { RefusalKind } from '../../common/reconnect';
import { classifyRefusal as classifyRefusal86 } from '../loginProtocol';

/** LoginAttempts::WAIT_TEXT: too many tries for one account, from the login and the game port. */
const TOO_OFTEN = 'Too many login attempts for this account. Please wait a few seconds and try again.';
/** ProtocolGame::login, with the number of characters its settings allow: the dropped session is still online. */
const STILL_ONLINE = /^You may only login with \d+ characters?$/;

export function classifyRefusal(message: string): RefusalKind {
  const line = message.split('\n', 1)[0].trim();
  if (line === TOO_OFTEN) return 'turnedAway';
  return STILL_ONLINE.test(line) ? 'later' : classifyRefusal86(message);
}
