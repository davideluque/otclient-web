import type { PacketDispatcher } from '../../common/PacketDispatcher';
import type { ChatChannelInfo, LoginProtocol, ProtocolConfig, ShopProtocol } from '../../common/types';
import { GameProtocol } from '../GameProtocol';
import { JameraServerOp, JameraClientOp } from './opcodes';
import { readQueue } from './loginQueue';
import { classifyRefusal, LOGIN_BLOCK_MINUTES } from './refusals';
import {
  parseShopOpen,
  parseShopGoods,
  buildShopBuyPacket,
  buildShopSellPacket,
  buildShopClosePacket,
} from './shopProtocol';

/**
 * The Jamera server's protocol: canonical OT 7.6 plus the server-custom
 * extensions layered on top, and nothing else. Extensions:
 *   - NPC shop window (0x7A-0x7C), exposed as `shop`
 *   - login queue frame on the game socket (0x16), exposed as `login.readQueue`
 * The canonical 7.6 GameProtocol has neither.
 */
export class JameraGameProtocol extends GameProtocol {
  override readonly serverOpcodes = JameraServerOp;
  override readonly clientOpcodes = JameraClientOp;
  declare readonly login: LoginProtocol & Required<Pick<LoginProtocol, 'readQueue'>>;
  readonly shop: ShopProtocol = {
    parseOpen: parseShopOpen,
    parseGoods: parseShopGoods,
    buildBuy: buildShopBuyPacket,
    buildSell: buildShopSellPacket,
    buildClose: buildShopClosePacket,
  };

  constructor(config: Partial<ProtocolConfig> = {}) {
    super(config);
    // `declare` emits no field, so the base object is still in place here.
    (this as { login: LoginProtocol }).login = { ...this.login, readQueue, classifyRefusal, blockMinutes: LOGIN_BLOCK_MINUTES };
  }

  override registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void {
    super.registerWireSkips(dispatcher, onChannelsRead);
    dispatcher.on(JameraServerOp.LoginQueue, (p) => { p.getString(); p.skip(1); });
    // The shop binding replaces these.
    dispatcher.on(JameraServerOp.ShopOpen, (p) => {
      p.getString(); // npc name
      const count = p.getU16();
      // U16 serverId, U16 clientSpriteId, U8 subType, name, U32 buy, U32 sell
      for (let i = 0; i < count; i++) { p.skip(5); p.getString(); p.skip(8); }
    });
    dispatcher.on(JameraServerOp.ShopGoods, (p) => {
      p.skip(4); // money
      const count = p.getU8();
      p.skip(count * 4); // U16 serverId + U16 owned count each
    });
    dispatcher.on(JameraServerOp.ShopClose, () => { /* opcode only */ });
  }
}
