import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { ClientOp } from './opcodes';
import type { ContainerOpenEvent, MapTileItem, WirePosition } from '../common/types';
import { parseItem } from '../7.6/mapParser';

/**
 * 0x6E sendContainer (:3970-4013), plain client: `U8 cid, item (the
 * container itself, count byte included), String name, U8 capacity,
 * U8 hasParent, U8 n, n × item`. No drag-and-drop/pagination fields (those
 * are OTCv8/Astra/Mehah only, :3993-3998). 7.6 sends the container as a
 * bare U16 id; add/update/remove (0x70-0x72) are unchanged from 7.6.
 */
export function parseContainerOpen(packet: InputPacket): ContainerOpenEvent {
  const containerId = packet.getU8();
  const containerItemId = parseItem(packet).id;
  const name = packet.getString();
  const capacity = packet.getU8();
  const hasParent = packet.getU8() !== 0;
  const itemCount = packet.getU8();
  const items: MapTileItem[] = [];
  for (let i = 0; i < itemCount; i++) items.push(parseItem(packet));
  return { containerId, containerItemId, name, capacity, hasParent, items, ...(name === 'Browse Field' ? { field: true } : {}) };
}

export function browseField({ x, y, z }: WirePosition): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.BrowseField);
  out.addPosition(x, y, z);
  return out;
}
