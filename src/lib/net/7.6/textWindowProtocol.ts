import type { InputPacket } from '../common/InputPacket';
import type { HouseWindowEvent, TextWindowEvent } from '../common/types';

/**
 * 7.6 text windows. 0x96: U32 windowId, U16 itemId, U16 maxLength, text,
 * writer. 0x97 house list: U8 listId, U32 windowId, text.
 */

export function parseTextWindow(packet: InputPacket): TextWindowEvent {
  const windowId = packet.getU32();
  const itemId = packet.getU16();
  const maxLength = packet.getU16();
  const text = packet.getString();
  const writer = packet.getString();
  return { windowId, itemId, maxLength, text, writer };
}

export function parseHouseWindow(packet: InputPacket): HouseWindowEvent {
  const listId = packet.getU8();
  const windowId = packet.getU32();
  const text = packet.getString();
  return { listId, windowId, text };
}
