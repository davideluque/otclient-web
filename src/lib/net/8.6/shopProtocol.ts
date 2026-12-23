import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import type { ShopGoodsEvent, ShopItem, ShopOpenEvent } from '../common/types';
import { buildShopClosePacket } from '../7.6/jamera/shopProtocol';
import { ClientOp } from './opcodes';

/**
 * Tibia 8.60 NPC trade, as TFS 1.8 writes it for a plain client:
 *   ShopOpen  0x7A: U8 count + count x (U16 id, U8 subType, String name,
 *             U32 weight, U32 buyPrice, U32 sellPrice) (sendShop :4064, AddShopItem :7417)
 *   ShopGoods 0x7B: U32 money + U8 count + count x (U16 id, U8 owned) (sendSaleItemList :4140)
 *   ShopClose 0x7C: opcode only (sendCloseShop :4133)
 * Unlike the Jamera window it carries weights but not the NPC's name, and
 * one id is both what requests echo and what is drawn.
 */
export function parseShopOpen(packet: InputPacket): ShopOpenEvent {
  const count = packet.getU8();
  const items: ShopItem[] = [];
  for (let i = 0; i < count; i++) {
    const id = packet.getU16();
    items.push({
      serverId: id,
      clientId: id,
      subType: packet.getU8(),
      name: packet.getString(),
      weight: packet.getU32(),
      buyPrice: packet.getU32(),
      sellPrice: packet.getU32(),
    });
  }
  return { npcName: null, items };
}

export function parseShopGoods(packet: InputPacket): ShopGoodsEvent {
  const money = packet.getU32();
  const count = packet.getU8();
  const items: ShopGoodsEvent['items'] = [];
  for (let i = 0; i < count; i++) items.push({ serverId: packet.getU16(), count: packet.getU8() });
  return { money, items };
}

/** parsePlayerPurchase :3101. Refused when too heavy, and never packed into bought backpacks. */
export function buildShopBuyPacket(id: number, subType: number, amount: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.ShopBuy);
  out.addU16(id);
  out.addU8(subType);
  out.addU8(amount);
  out.addU8(0); // ignore capacity
  out.addU8(0); // buy with backpacks
  return out;
}

/** parsePlayerSale :3113. What the character wears is not sold. */
export function buildShopSellPacket(id: number, subType: number, amount: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.ShopSell);
  out.addU16(id);
  out.addU8(subType);
  out.addU8(amount);
  out.addU8(1); // ignore equipped
  return out;
}

export const buildShopClose = buildShopClosePacket;
