import type { InputPacket } from '../common/InputPacket';
import type { MapTileItem, TradeOfferEvent } from '../common/types';
import { parseItem } from './mapParser';

/** 7.6 trade offer (own 0x7D / counter 0x7E): name, U8 count, count x item. */
export function parseTradeOffer(packet: InputPacket): TradeOfferEvent {
  const name = packet.getString();
  const count = packet.getU8();
  const items: MapTileItem[] = [];
  for (let i = 0; i < count; i++) items.push(parseItem(packet));
  return { name, items };
}
