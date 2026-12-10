import type { InputPacket } from '../common/InputPacket';
import type { InventoryClearEvent, InventorySetEvent } from '../common/types';
import { parseItem } from './mapParser';

/** 7.6 inventory slot packets: 0x78 (U8 slot + item), 0x79 (U8 slot). */

export function parseInventorySet(packet: InputPacket): InventorySetEvent {
  const slot = packet.getU8();
  const item = parseItem(packet);
  return { slot, item };
}

export function parseInventoryClear(packet: InputPacket): InventoryClearEvent {
  return { slot: packet.getU8() };
}
