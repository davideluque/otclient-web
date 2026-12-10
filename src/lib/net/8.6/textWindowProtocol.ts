import type { InputPacket } from '../common/InputPacket';
import type { TextWindowEvent } from '../common/types';

/**
 * 0x96 sendTextWindow (:5694-5738): `U32 windowId, U16 itemClientId,
 * U16 maxLength, String text, String writer, String date`. Read-only
 * windows send the text's byte length as maxLength; both writers send an
 * empty string for a missing writer or date. The date is 8.x-only and is
 * not shown yet. The house window (0x97) is unchanged from 7.6.
 */
export function parseTextWindow(packet: InputPacket): TextWindowEvent {
  const windowId = packet.getU32();
  const itemId = packet.getU16();
  const maxLength = packet.getU16();
  const text = packet.getString();
  const writer = packet.getString();
  packet.getString(); // written date
  return { windowId, itemId, maxLength, text, writer };
}
