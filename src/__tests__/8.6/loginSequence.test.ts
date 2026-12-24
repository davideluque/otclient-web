import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import type { InventorySetEvent, PlayerSkills, PlayerStats, TextMessageEvent } from '../../lib/net/common/types';
import { GameWorld } from '../../lib/GameWorld';
import { addCreature, addPos, GOLD, GRASS, makeDat, WALL, writeMapArea } from './fixtures';

beforeAll(() => setItemWireFlags(makeDat()));
afterAll(() => resetItemWireFlags());

const SELF = 0x10000001;
const RAT = 0x40000002;
const POS = { x: 1000, y: 1000, z: 7 };

/**
 * The reply a plain 8.60 client gets after a successful game login:
 * ProtocolGame::sendAddCreature for the player itself
 * (protocolgame.cpp:5320-5391), in the order it writes, coalesced into
 * one frame the way the output buffer batches them.
 */
function loginReply(): OutputPacket {
  const o = new OutputPacket(16 * 1024);
  // 1. 0x0A self appear :5320-5333 — id, beat duration 0x32, canReportBugs.
  o.addU8(0x0a); o.addU32(SELF); o.addU16(0x32); o.addU8(0);

  // 2. 0x64 map description :5102-5110 — own position, then floors 7..0 of
  // the 18×14 area from (x-8, y-6). Floor 7 is grass everywhere; the
  // player stands at cell (8,6) with a gold stack, a rat at (10,6), a wall
  // at (0,0) of floor 6 (offset +1 → world (993, 995, 6)).
  o.addU8(0x64); addPos(o, POS.x, POS.y, POS.z);
  writeMapArea(o, 8, 18, 14, (f, x, y) => {
    if (f === 1 && x === 0 && y === 0) return (t) => t.addU16(WALL);
    if (f !== 0) return null;
    if (x === 8 && y === 6) return (t) => {
      t.addU16(GRASS);
      addCreature(t, { id: SELF, name: 'Trinity', direction: 2, speed: 220, passable: 1,
        outfit: { lookType: 128, head: 78, body: 69, legs: 58, feet: 76, addons: 1, mount: 0 } });
      t.addU16(GOLD); t.addU8(25);
    };
    if (x === 10 && y === 6) return (t) => {
      t.addU16(GRASS);
      addCreature(t, { removeId: 0, id: RAT, name: 'Rat', health: 100, direction: 3, speed: 150,
        outfit: { lookType: 21 }, emblem: 0, passable: 1 });
    };
    return (t) => t.addU16(GRASS);
  });

  // 3. 0x83 login effect (game.cpp:1660 → sendMagicEffect :4577), U16 effect id.
  o.addU8(0x83); addPos(o, POS.x, POS.y, POS.z); o.addU16(11);

  // 4. Inventory :5345-5350 — slots 1..10, 0x78 slot + item or 0x79 slot.
  for (let slot = 1; slot <= 10; slot++) {
    if (slot === 10) { o.addU8(0x78); o.addU8(slot); o.addU16(GOLD); o.addU8(100); }
    else if (slot === 3) { o.addU8(0x78); o.addU8(slot); o.addU16(WALL); }
    else { o.addU8(0x79); o.addU8(slot); }
  }

  // 5. 0xA0 stats :7158-7230, 0xA1 skills :7232-7241.
  o.addU8(0xa0);
  o.addU32(185); o.addU32(185); o.addU32(47000); o.addU32(4200); o.addU16(8); o.addU8(50);
  o.addU32(35); o.addU32(35); o.addU8(0); o.addU8(0); o.addU8(100); o.addU16(2520);
  o.addU8(0xa1);
  for (let i = 0; i < 7; i++) { o.addU8(10); o.addU8(0); }

  // 6. 0x82 world light :7275, 0x8D own light :7286.
  o.addU8(0x82); o.addU8(250); o.addU8(215);
  o.addU8(0x8d); o.addU32(SELF); o.addU8(0); o.addU8(0);

  // 7. 0xD2 VIP entry :6812, then 0xA2 icons :3803 (Player::sendIcons).
  o.addU8(0xd2); o.addU32(42); o.addString('Bob'); o.addU8(1);
  o.addU8(0xa2); o.addU16(0);

  // finishLogin: Lua onLogin welcome text, 0xB4 MESSAGE_STATUS_DEFAULT.
  o.addU8(0xb4); o.addU8(24); o.addString('Your last visit was on Thursday.');
  return o;
}

describe('8.6 login sequence through the dispatcher', () => {
  it('builds the world from the server reply and consumes every byte', () => {
    const protocol = new GameProtocol();
    const dispatcher = new PacketDispatcher();
    protocol.registerWireSkips(dispatcher);
    const world = new GameWorld(protocol);
    world.setDatIndex(new Map(makeDat().items.map((t) => [t.id, t])));
    world.registerHandlers(dispatcher);

    // Stand-ins for the HUD bindings: parse through the protocol.
    let stats: PlayerStats | undefined;
    let skills: PlayerSkills | undefined;
    let icons: number | undefined;
    const inventory: InventorySetEvent[] = [];
    const texts: TextMessageEvent[] = [];
    dispatcher.on(protocol.serverOpcodes.PlayerStats, (p) => { stats = protocol.player.parseStats(p); });
    dispatcher.on(protocol.serverOpcodes.PlayerSkills, (p) => { skills = protocol.player.parseSkills(p); });
    dispatcher.on(protocol.serverOpcodes.Icons, (p) => { icons = protocol.player.parseIcons(p); });
    dispatcher.on(protocol.serverOpcodes.InventorySet, (p) => { inventory.push(protocol.inventory.parseSet(p)); });
    dispatcher.on(protocol.serverOpcodes.TextMessage, (p) => { texts.push(protocol.chat.parseTextMessage(p)); });

    const SENTINEL = 0x05;
    let reachedEnd = false;
    dispatcher.on(SENTINEL, () => { reachedEnd = true; });
    const reply = loginReply();
    reply.addU8(SENTINEL);
    const packet = new InputPacket(reply.toArrayBuffer());
    dispatcher.dispatch(packet);

    expect(reachedEnd).toBe(true);
    expect(packet.bytesLeft).toBe(0);

    expect(world.playerCreatureId).toBe(SELF);
    expect([world.playerX, world.playerY, world.playerZ]).toEqual([POS.x, POS.y, POS.z]);

    const own = world.getTile(POS.x, POS.y, POS.z)!;
    expect(own.things.map((t) => t.kind)).toEqual(['item', 'creature', 'item']);
    expect(own.items).toEqual([{ id: GRASS }, { id: GOLD, count: 25 }]);
    expect(own.creatures[0]).toMatchObject({
      id: SELF, name: 'Trinity', walkthrough: false,
      outfit: { lookType: 128, head: 78, body: 69, legs: 58, feet: 76, addons: 1, mount: 0 },
    });

    expect(world.getCreature(RAT)).toMatchObject({ name: 'Rat', x: POS.x + 2, y: POS.y, z: 7, direction: 3, speed: 150 });
    expect(world.getTile(POS.x - 8, POS.y - 6, 7)?.items).toEqual([{ id: GRASS }]);
    // Floor 6 is drawn one tile up-left: its (0,0) cell is world (x-8+1, y-6+1).
    expect(world.getTile(POS.x - 7, POS.y - 5, 6)?.items).toEqual([{ id: WALL }]);

    expect(world.magicEffects.map(({ x, y, z, effectId }) => ({ x, y, z, effectId })))
      .toEqual([{ ...POS, effectId: 11 }]);
    expect(world.worldLight).toEqual({ level: 250, color: 215 });

    expect(inventory).toEqual([{ slot: 3, item: { id: WALL } }, { slot: 10, item: { id: GOLD, count: 100 } }]);
    expect(stats).toMatchObject({ health: 185, maxHealth: 185, capacity: 470, level: 8, mana: 35, soul: 100 });
    expect(skills?.sword).toEqual({ level: 10, percent: 0 });
    expect(icons).toBe(0);
    expect(texts).toEqual([{ messageClass: 'statusDefault', text: 'Your last visit was on Thursday.' }]);
  });

  it('keeps addons and mount when the player changes outfit', () => {
    const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), world = new GameWorld(protocol);
    protocol.registerWireSkips(dispatcher);
    world.setDatIndex(new Map(makeDat().items.map((t) => [t.id, t])));
    world.registerHandlers(dispatcher);
    dispatcher.dispatch(new InputPacket(loginReply().toArrayBuffer()));
    let looks: unknown;
    world.onSelfOutfit = () => { looks = world.getCreature(world.playerCreatureId)?.outfit; };
    const o = new OutputPacket();
    o.addU8(0x8e); o.addU32(world.playerCreatureId); o.addU16(136);
    for (const part of [9, 8, 7, 6, 3]) o.addU8(part);
    o.addU16(368);
    dispatcher.dispatch(new InputPacket(o.toArrayBuffer()));
    expect(looks).toEqual({ lookType: 136, head: 9, body: 8, legs: 7, feet: 6, addons: 3, mount: 368 });
  });

  it('applies 8.6 tile updates after login: stackpos adds and creature re-descriptions', () => {
    const protocol = new GameProtocol();
    const dispatcher = new PacketDispatcher();
    protocol.registerWireSkips(dispatcher);
    const world = new GameWorld(protocol);
    world.setDatIndex(new Map(makeDat().items.map((t) => [t.id, t])));
    world.registerHandlers(dispatcher);
    dispatcher.dispatch(new InputPacket(loginReply().toArrayBuffer()));

    const ratPos = { x: POS.x + 2, y: POS.y, z: 7 };
    const o = new OutputPacket();
    // sendUpdateTileCreature :5233-5252 — the rat re-described at stackpos 1.
    o.addU8(0x6b); addPos(o, ratPos.x, ratPos.y, ratPos.z); o.addU8(1);
    addCreature(o, { known: true, id: RAT, health: 40, direction: 0, speed: 150, outfit: { lookType: 21 }, skull: 1 });
    // sendAddTileItem :5176-5192 — gold dropped at stackpos 2 (after the rat).
    o.addU8(0x6a); addPos(o, ratPos.x, ratPos.y, ratPos.z); o.addU8(2); o.addU16(GOLD); o.addU8(3);
    // sendCreatureTurn :4295-4315.
    o.addU8(0x6b); addPos(o, ratPos.x, ratPos.y, ratPos.z); o.addU8(1); o.addU16(0x63); o.addU32(RAT); o.addU8(1);
    const frame = new InputPacket(o.toArrayBuffer());
    dispatcher.dispatch(frame);
    expect(frame.bytesLeft).toBe(0);

    const tile = world.getTile(ratPos.x, ratPos.y, ratPos.z)!;
    expect(tile.things.map((t) => t.kind)).toEqual(['item', 'creature', 'item']);
    expect(tile.creatures[0]).toMatchObject({ id: RAT, health: 40, skull: 'Yellow', direction: 1 });
    expect(world.getCreature(RAT)).toMatchObject({ name: 'Rat', health: 40, direction: 1 });
    expect(tile.items.at(-1)).toEqual({ id: GOLD, count: 3 });
  });
});
