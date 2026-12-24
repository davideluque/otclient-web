import { parseItem } from '../../7.6/mapParser';
import type { InputPacket } from '../../common/InputPacket';
import type { TextWindowEvent } from '../../common/types';

/** 0x96: the item is a whole one, with its amount where it has one. */
export function parseTextWindow(packet: InputPacket): TextWindowEvent {
  const windowId = packet.getU32();
  const itemId = parseItem(packet).id;
  const maxLength = packet.getU16();
  const text = packet.getString();
  const writer = packet.getString();
  packet.getString(); // written date; not shown yet
  return { windowId, itemId, maxLength, text, writer };
}
