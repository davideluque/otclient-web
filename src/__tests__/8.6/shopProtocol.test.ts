// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { bindShop } from '../../lib/jamera/shopBinding';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import type { GameClient } from '../../lib/net/common/GameClient';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';

const bytes = (packet: unknown) => [...new Uint8Array((packet as OutputPacket).toArrayBuffer())];

/** sendShop with a stackable and a fluid (whose fluid type travels as the subtype). */
function openFrame() {
  const out = new OutputPacket();
  out.addU8(0x7a);
  out.addU8(2);
  out.addU16(3600); out.addU8(0); out.addString('bread'); out.addU32(500); out.addU32(8); out.addU32(0);
  out.addU16(2874); out.addU8(7); out.addString('vial of oil'); out.addU32(180); out.addU32(20); out.addU32(5);
  return out;
}
function goodsFrame() {
  const out = new OutputPacket();
  out.addU8(0x7b);
  out.addU32(1234);
  out.addU8(1);
  out.addU16(2874); out.addU8(3);
  return out;
}

function setup(npcName?: () => string | null) {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), send = vi.fn();
  protocol.registerWireSkips(dispatcher);
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, send } as unknown as GameClient;
  const binding = bindShop(client, undefined, { npcName });
  if (!binding) throw new Error('8.60 must provide a shop');
  const receive = (out: OutputPacket) => dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  return { protocol, binding, receive };
}

describe('8.60 NPC shop', () => {
  it('opens from the server message, with weights, money and holdings, named after the NPC being talked to', () => {
    const { binding, receive } = setup(() => 'Lector');
    receive(openFrame());
    receive(goodsFrame());
    const shop = binding.manager.current!;
    expect(shop.npcName).toBe('Lector');
    expect(shop.owner).toBeNull(); // the message does not say: the name is a guess
    expect(shop.items).toEqual([
      { serverId: 3600, clientId: 3600, subType: 0, name: 'bread', weight: 500, buyPrice: 8, sellPrice: 0 },
      { serverId: 2874, clientId: 2874, subType: 7, name: 'vial of oil', weight: 180, buyPrice: 20, sellPrice: 5 },
    ]);
    expect(shop.money).toBe(1234);
    expect(shop.goods.get(2874)).toBe(3);
    const close = new OutputPacket();
    close.addU8(0x7c);
    receive(close);
    expect(binding.manager.current).toBeNull();
  });

  it('is titled Shop when nobody knows whose it is', () => {
    const { binding, receive } = setup();
    receive(openFrame());
    expect(binding.manager.current!.npcName).toBe('Shop');
  });

  it('writes purchases, sales and the close as TFS reads them', () => {
    const { shop } = new GameProtocol();
    expect(bytes(shop.buildBuy(3600, 0, 10))).toEqual([0x7a, 0x10, 0x0e, 0, 10, 0, 0]);
    expect(bytes(shop.buildSell(2874, 7, 3))).toEqual([0x7b, 0x3a, 0x0b, 7, 3, 1]);
    expect(bytes(shop.buildClose())).toEqual([0x7c]);
  });
});
