/**
 * Baseline consumers for every 8.60 server opcode the client does not (yet)
 * act on; see 7.6/wireSkips.ts for why they exist. The 7.6 set is
 * registered first, then every 8.60 layout that differs is overridden and
 * the 8.x-only opcodes are added. Sizes are what TFS 1.8 Downgrade 8.60
 * writes for a plain client (protocolgame.cpp unless noted).
 *
 * Register BEFORE stateful consumers (PacketDispatcher.on is last-write-wins).
 */
import type { PacketDispatcher } from '../common/PacketDispatcher';
import type { InputPacket } from '../common/InputPacket';
import type { ChatChannelInfo, GameProtocol } from '../common/types';
import { registerWireSkips as registerWireSkips76 } from '../7.6/wireSkips';
import { ServerOp } from './opcodes';

export function registerWireSkips(dispatcher: PacketDispatcher, protocol: GameProtocol, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void {
  registerWireSkips76(dispatcher, protocol, onChannelsRead);

  const skipBytes = (n: number) => (p: InputPacket): void => { p.skip(n); };
  const readString = (p: InputPacket): void => { p.getString(); };
  const consumeOpcodeOnly = (): void => { /* opcode only */ };

  // 0x0B GM actions does not exist in this server.
  dispatcher.off(ServerOp.GMActions);

  // Layouts that differ from 7.6.
  dispatcher.on(ServerOp.ContainerOpen, (p) => { protocol.containers.parseOpen(p); }); // :3970
  dispatcher.on(ServerOp.MagicEffect, skipBytes(5 + 2)); // pos, U16 effect :4577
  dispatcher.on(ServerOp.DistanceShot, skipBytes(5 + 5 + 2)); // pos, pos, U16 missile :4564
  dispatcher.on(ServerOp.PlayerStats, skipBytes(32)); // AddPlayerStats :7158
  dispatcher.on(ServerOp.Icons, skipBytes(2)); // U16 :3803
  dispatcher.on(ServerOp.CancelTarget, skipBytes(4)); // U32 0 :4411
  dispatcher.on(ServerOp.TextWindow, (p) => { protocol.textWindows.parseTextWindow(p); }); // :5694
  dispatcher.on(ServerOp.HouseWindow, (p) => { protocol.textWindows.parseHouseWindow(p); }); // :5740
  dispatcher.on(ServerOp.OutfitWindow, (p) => { protocol.outfits.parseWindow(p); }); // :5750

  // Opcodes 7.6 does not have.
  dispatcher.on(ServerOp.LoginQueue, (p) => { p.getString(); p.skip(1); }); // :793
  dispatcher.on(ServerOp.FYIBox, readString); // :4663
  dispatcher.on(ServerOp.CreatureWalkthrough, skipBytes(5)); // U32 id, U8 :3512
  dispatcher.on(ServerOp.Tutorial, skipBytes(1)); // :3601
  dispatcher.on(ServerOp.MinimapMark, (p) => { p.skip(5 + 1); p.getString(); }); // pos, U8 type, String :3609
  dispatcher.on(ServerOp.PreyTimeLeft, skipBytes(1 + 2)); // U8 slot, U16 time (prey_system.lua:825-831)
  dispatcher.on(ServerOp.CharacterTitles, (p) => { // character_titles.lua:124-147
    p.skip(3); // U8 11, U8 0, U8 current title
    const count = p.getU8();
    for (let i = 0; i < count; i++) { p.skip(1); p.getString(); p.getString(); p.skip(2); }
  });
  // NPC trade (sendShop :4064, AddShopItem :7417; sendSaleItemList :4140).
  // TODO(#694): the controller conversation and shop (gamepad/npcConversation.ts,
  // shopBinding.ts) only reach 7.6 through `GameProtocol.shop`, which 8.60 does
  // not provide yet, so Trade opens nothing here. To support it, expose a
  // `shop` on the 8.60 GameProtocol with its own wire layout, which differs from
  // the Jamera one: 0x7A has no NPC name, a U8 count and per item U16 clientId,
  // U8 subType, name, U32 weight, U32 buy, U32 sell; 0x7B carries U8 counts;
  // purchase (C->S 0x7A) adds U8 ignoreCapacity and U8 buyWithBackpacks. Talking
  // also differs: TFS 8.60 NPCs hear TALKTYPE_PRIVATE_PN (4) on the NPCs channel
  // (Game::playerSpeakToNpc) and answer with TALKTYPE_PRIVATE_NP (5), so `say`
  // would need to address the NPC channel for the conversation to be heard.
  dispatcher.on(ServerOp.NpcShopOpen, (p) => {
    const count = p.getU8();
    for (let i = 0; i < count; i++) { p.skip(2 + 1); p.getString(); p.skip(4 + 4 + 4); }
  });
  dispatcher.on(ServerOp.NpcShopGoods, (p) => {
    p.skip(4); // money
    const count = p.getU8();
    p.skip(count * (2 + 1));
  });
  dispatcher.on(ServerOp.NpcShopClose, consumeOpcodeOnly);

  // Rule-violation server packets do not exist in this server; their 7.6
  // skips are dropped rather than left guessing.
  for (const op of [
    ServerOp.RuleViolationsChannel, ServerOp.RuleViolationRemove,
    ServerOp.RuleViolationCancel, ServerOp.RuleViolationLock,
  ]) dispatcher.off(op);
}
