import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { ServerOp } from '../../lib/net/8.6/opcodes';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import { addOutfit, addPos, GOLD, makeDat, WALL } from './fixtures';

beforeAll(() => setItemWireFlags(makeDat()));
afterAll(() => resetItemWireFlags());

/**
 * Each payload mirrors what TFS 1.8 Downgrade 8.60 writes for a plain
 * client (protocolgame.cpp unless noted). A sentinel opcode follows the
 * payload: it only dispatches if the skip consumed exactly the payload.
 */
describe('8.6 registerWireSkips frame integrity', () => {
  const protocol = new GameProtocol();
  const SENTINEL = 0x05;

  const cases: Array<{ name: string; opcode: number; write: (o: OutputPacket) => void }> = [
    { name: 'LoginQueue :793', opcode: ServerOp.LoginQueue, write: (o) => { o.addString('wait'); o.addU8(5); } },
    { name: 'FYIBox :4663', opcode: ServerOp.FYIBox, write: (o) => o.addString('Hello') },
    { name: 'ContainerOpen :3970', opcode: ServerOp.ContainerOpen, write: (o) => {
      o.addU8(0); o.addU16(GOLD); o.addU8(1); o.addString('Bag'); o.addU8(8); o.addU8(0);
      o.addU8(2); o.addU16(WALL); o.addU16(GOLD); o.addU8(7);
    } },
    { name: 'ContainerAddItem :5645', opcode: ServerOp.ContainerAddItem, write: (o) => { o.addU8(0); o.addU16(GOLD); o.addU8(1); } },
    { name: 'ContainerUpdateItem :5657', opcode: ServerOp.ContainerUpdateItem, write: (o) => { o.addU8(0); o.addU8(3); o.addU16(WALL); } },
    { name: 'ContainerRemoveItem :5676', opcode: ServerOp.ContainerRemoveItem, write: (o) => { o.addU8(0); o.addU8(3); } },
    { name: 'InventorySet :5546', opcode: ServerOp.InventorySet, write: (o) => { o.addU8(1); o.addU16(WALL); } },
    { name: 'TradeRequest :4241', opcode: ServerOp.TradeRequest, write: (o) => { o.addString('Bob'); o.addU8(1); o.addU16(GOLD); o.addU8(3); } },
    { name: 'TradeClose :4280', opcode: ServerOp.TradeClose, write: () => {} },
    { name: 'NpcShopOpen :4064/AddShopItem :7417', opcode: ServerOp.NpcShopOpen, write: (o) => {
      o.addU8(2);
      for (const id of [WALL, GOLD]) { o.addU16(id); o.addU8(0); o.addString('thing'); o.addU32(1500); o.addU32(10); o.addU32(5); }
    } },
    { name: 'NpcShopGoods :4140', opcode: ServerOp.NpcShopGoods, write: (o) => { o.addU32(1234); o.addU8(2); o.addU16(WALL); o.addU8(1); o.addU16(GOLD); o.addU8(255); } },
    { name: 'NpcShopClose :4133', opcode: ServerOp.NpcShopClose, write: () => {} },
    { name: 'WorldLight :7275', opcode: ServerOp.WorldLight, write: (o) => { o.addU8(250); o.addU8(215); } },
    { name: 'MagicEffect :4577', opcode: ServerOp.MagicEffect, write: (o) => { addPos(o, 1, 2, 7); o.addU16(13); } },
    { name: 'AnimatedText :6822', opcode: ServerOp.AnimatedText, write: (o) => { addPos(o, 1, 2, 7); o.addU8(180); o.addString('15'); } },
    { name: 'DistanceShot :4564', opcode: ServerOp.DistanceShot, write: (o) => { addPos(o, 1, 2, 7); addPos(o, 3, 4, 7); o.addU16(5); } },
    { name: 'CreatureSquare :3567', opcode: ServerOp.CreatureSquare, write: (o) => { o.addU32(1); o.addU8(0); } },
    { name: 'CreatureLight :7286', opcode: ServerOp.CreatureLight, write: (o) => { o.addU32(1); o.addU8(6); o.addU8(215); } },
    { name: 'CreatureSkull :3544', opcode: ServerOp.CreatureSkull, write: (o) => { o.addU32(1); o.addU8(5); } },
    { name: 'CreatureShield :3525', opcode: ServerOp.CreatureShield, write: (o) => { o.addU32(1); o.addU8(10); } },
    { name: 'CreatureWalkthrough :3512', opcode: ServerOp.CreatureWalkthrough, write: (o) => { o.addU32(1); o.addU8(0); } },
    { name: 'TextWindow :5694', opcode: ServerOp.TextWindow, write: (o) => {
      o.addU32(1); o.addU16(WALL); o.addU16(4); o.addString('text'); o.addString(''); o.addString('');
    } },
    { name: 'TextWindow (id, text) :5727', opcode: ServerOp.TextWindow, write: (o) => {
      o.addU32(1); o.addU16(WALL); o.addU16(4); o.addString('text'); o.addU16(0); o.addU16(0);
    } },
    { name: 'HouseWindow :5740', opcode: ServerOp.HouseWindow, write: (o) => { o.addU8(0); o.addU32(1); o.addString('Bob'); } },
    { name: 'OutfitWindow :5750', opcode: ServerOp.OutfitWindow, write: (o) => {
      addOutfit(o, { lookType: 128, head: 1, body: 2, legs: 3, feet: 4 });
      o.addU16(1); o.addU16(128); o.addString('Citizen'); o.addU8(0);
      o.addU8(0);
    } },
    { name: 'PlayerStats :7158', opcode: ServerOp.PlayerStats, write: (o) => { for (let i = 0; i < 32; i++) o.addU8(1); } },
    { name: 'PlayerSkills :7232', opcode: ServerOp.PlayerSkills, write: (o) => { for (let i = 0; i < 14; i++) o.addU8(1); } },
    { name: 'Icons :3803', opcode: ServerOp.Icons, write: (o) => o.addU16(0x8001) },
    { name: 'CancelTarget :4411', opcode: ServerOp.CancelTarget, write: (o) => o.addU32(0) },
    { name: 'VipState :6812', opcode: ServerOp.VipState, write: (o) => { o.addU32(1); o.addString('Bob'); o.addU8(1); } },
    { name: 'VipLogin :6804', opcode: ServerOp.VipLogin, write: (o) => o.addU32(1) },
    { name: 'TextMessage :3702', opcode: ServerOp.TextMessage, write: (o) => { o.addU8(26); o.addString('Sorry, not possible.'); } },
    { name: 'CancelWalk :4434', opcode: ServerOp.CancelWalk, write: (o) => o.addU8(2) },
    { name: 'CreatureSpeak :4317', opcode: ServerOp.CreatureSpeak, write: (o) => {
      o.addU32(0); o.addString('Bob'); o.addU16(8); o.addU8(1); addPos(o, 1, 2, 7); o.addString('hi');
    } },
    { name: 'ChannelsDialog :3736', opcode: ServerOp.ChannelsDialog, write: (o) => { o.addU8(1); o.addU16(5); o.addString('Trade'); } },
    { name: 'ChannelOpen :3765', opcode: ServerOp.ChannelOpen, write: (o) => { o.addU16(5); o.addString('Trade'); } },
    { name: 'PrivateChannelOpen :3261', opcode: ServerOp.PrivateChannelOpen, write: (o) => o.addString('Bob') },
    { name: 'PrivateChannelCreate :3727', opcode: ServerOp.PrivateChannelCreate, write: (o) => { o.addU16(0x100); o.addString('Bob') } },
    { name: 'ChannelClose :3719', opcode: ServerOp.ChannelClose, write: (o) => o.addU16(0x100) },
    { name: 'Tutorial :3601', opcode: ServerOp.Tutorial, write: (o) => o.addU8(3) },
    { name: 'MinimapMark :3609', opcode: ServerOp.MinimapMark, write: (o) => { addPos(o, 1, 2, 7); o.addU8(4); o.addString('Temple'); } },
    { name: 'PreyTimeLeft (prey_system.lua:825)', opcode: ServerOp.PreyTimeLeft, write: (o) => { o.addU8(0); o.addU16(3600); } },
    { name: 'CharacterTitles (character_titles.lua:124)', opcode: ServerOp.CharacterTitles, write: (o) => {
      o.addU8(11); o.addU8(0); o.addU8(1); o.addU8(1);
      o.addU8(1); o.addString('Hero'); o.addString('Slew things'); o.addU8(1); o.addU8(1);
    } },
    { name: 'ReloginWindow :3619', opcode: ServerOp.ReloginWindow, write: () => {} },
  ];

  for (const { name, opcode, write } of cases) {
    it(`consumes exactly ${name}`, () => {
      const dispatcher = new PacketDispatcher();
      protocol.registerWireSkips(dispatcher);
      let reached = false;
      dispatcher.on(SENTINEL, () => { reached = true; });
      const out = new OutputPacket();
      out.addU8(opcode);
      write(out);
      out.addU8(SENTINEL);
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
      expect(reached).toBe(true);
    });
  }

  it('registers no skip for opcodes this server never sends', () => {
    const dispatcher = new PacketDispatcher();
    const seen = new Set<number>();
    const on = dispatcher.on.bind(dispatcher);
    dispatcher.on = (op, handler) => { seen.add(op); on(op, handler); };
    const off = dispatcher.off.bind(dispatcher);
    dispatcher.off = (op) => { seen.delete(op); off(op); };
    protocol.registerWireSkips(dispatcher);
    for (const op of [0x0b, 0xae, 0xaf, 0xb0, 0xb1]) expect(seen.has(op)).toBe(false);
  });
});
