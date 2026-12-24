import type { InputPacket } from '../../common/InputPacket';
import type { ShopGoodsEvent } from '../../common/types';

/** 0x7B: money in 64 bits, because the bank counts too, then what the NPC buys from the player. */
export function parseShopGoods(packet: InputPacket): ShopGoodsEvent {
  const low = packet.getU32();
  const money = low + packet.getU32() * 2 ** 32;
  const items: ShopGoodsEvent['items'] = [];
  for (let left = packet.getU8(); left > 0; left--) items.push({ serverId: packet.getU16(), count: packet.getU8() });
  return { money, items };
}
