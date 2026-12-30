import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import { InputPacket } from '../../lib/net/common/InputPacket';
import type { SpeakKind, TextMessageKind } from '../../lib/net/common/types';
import { speakKind } from '../../lib/net/8.6/chatProtocol';
import { addCreature, addOutfit, addPos, GOLD, GRASS, makeDat, packet, VIAL, WALL, writeMapArea } from './fixtures';

beforeAll(() => setItemWireFlags(makeDat()));
afterAll(() => resetItemWireFlags());

const protocol = new GameProtocol();

/** Every fixture must be consumed exactly. */
function done(p: InputPacket): void {
  expect(p.bytesLeft).toBe(0);
}

describe('8.6 creature block (AddCreature protocolgame.cpp:7035-7146)', () => {
  it('reads the unknown form: removeId, id, name, outfit with addons + mount, emblem, passable', () => {
    const p = packet((o) => addCreature(o, {
      removeId: 0x40000009, id: 0x10000001, name: 'Trinity', health: 75, direction: 1,
      outfit: { lookType: 131, head: 1, body: 2, legs: 3, feet: 4, addons: 3, mount: 368 },
      lightLevel: 7, lightColor: 215, speed: 440, skull: 5, shield: 6, emblem: 2, passable: 0,
    }));
    p.skip(2); // 0x61 marker, consumed by the tile reader
    expect(protocol.map.parseCreature(p, true)).toEqual({
      id: 0x10000001, forgottenId: 0x40000009, name: 'Trinity', health: 75, direction: 1,
      outfit: { lookType: 131, head: 1, body: 2, legs: 3, feet: 4, addons: 3, mount: 368 },
      lightLevel: 7, lightColor: 215, speed: 440, skull: 'Black', shield: 'Leader', sharedExp: 'Active', walkthrough: true, guildmate: false,
    });
    done(p);
  });

  // 1 (ally) and 4 (member) both stand for the own guild; which one is sent depends on the server and on a guild war (const.h GuildEmblems_t).
  it.each([[0, false], [1, true], [2, false], [3, false], [4, true]])('knows a guild member by emblem %i: %s', (emblem, guildmate) => {
    const p = packet((o) => addCreature(o, { id: 0x10000001, name: 'Sam', emblem }));
    p.skip(2);
    expect(protocol.map.parseCreature(p, true).guildmate).toBe(guildmate);
    done(p);
  });

  it('reads the known form without name or emblem, and an item outfit (lookTypeEx)', () => {
    const p = packet((o) => addCreature(o, { known: true, id: 0x40000001, outfit: { lookType: 0, lookTypeEx: 3058 }, passable: 1 }));
    p.skip(2);
    const c = protocol.map.parseCreature(p, false);
    expect(c).toMatchObject({ id: 0x40000001, name: '', walkthrough: false });
    expect(c.outfit).toEqual({ lookType: 0, head: 0, body: 0, legs: 0, feet: 0, addons: 0, mount: 0, lookTypeEx: 3058 });
    done(p);
  });

  it('classifies creature ids by the server id ranges', () => {
    expect(protocol.creature.isMonsterId(0x40000001)).toBe(true);
    expect(protocol.creature.isMonsterId(0x10000001)).toBe(false);
    expect(protocol.creature.isMonsterId(0x80000001)).toBe(false);
    // Player::playerAutoID 0x10000000 (player.cpp:297, player.h:199).
    expect(protocol.creature.isPlayerId(0x10000001)).toBe(true);
    expect(protocol.creature.isPlayerId(0x3fffffff)).toBe(true);
    expect(protocol.creature.isPlayerId(0x40000001)).toBe(false);
    expect(protocol.creature.isPlayerId(0x80000001)).toBe(false);
    expect(protocol.creature.isPlayerId(0)).toBe(false);
  });
});

describe('8.6 creature updates', () => {
  it('0x8E outfit (sendCreatureOutfit :3269): id + outfit with mount', () => {
    const p = packet((o) => { o.addU32(7); addOutfit(o, { lookType: 136, head: 9, body: 8, legs: 7, feet: 6, addons: 1, mount: 0 }); });
    expect(protocol.creature.parseOutfit(p)).toEqual({
      type: 'outfit', creatureId: 7, lookType: 136, head: 9, body: 8, legs: 7, feet: 6, addons: 1, mount: 0,
    });
    done(p);
  });

  it('0x90 skull (:3544) and 0x91 shield (:3525)', () => {
    expect(protocol.creature.parseSkull(packet((o) => { o.addU32(5); o.addU8(4); })))
      .toEqual({ creatureId: 5, markers: { skull: 'Red' } });
    expect(protocol.creature.parseShield(packet((o) => { o.addU32(5); o.addU8(9); })))
      .toEqual({ creatureId: 5, markers: { shield: 'Member', sharedExp: 'Inactive' } });
  });

  it('0x8C health, 0x8D light, 0x8F speed keep the 7.6 layouts (:4642, :7286, :4419)', () => {
    expect(protocol.creature.parseHealth(packet((o) => { o.addU32(5); o.addU8(40); })).healthPercent).toBe(40);
    expect(protocol.creature.parseLight(packet((o) => { o.addU32(5); o.addU8(6); o.addU8(215); })))
      .toMatchObject({ lightLevel: 6, lightColor: 215 });
    expect(protocol.creature.parseSpeed(packet((o) => { o.addU32(5); o.addU16(300); })).speed).toBe(300);
  });
});

describe('8.6 tile operations', () => {
  it('0x6A item add carries a stackpos (sendAddTileItem :5176-5192)', () => {
    const p = packet((o) => { o.addU8(2); o.addU16(GOLD); o.addU8(37); });
    expect(protocol.map.parseTileAdd(p)).toEqual({ stackPos: 2, thing: { kind: 'item', item: { id: GOLD, count: 37 } } });
    done(p);
  });

  it('0x6A creature add carries a stackpos (sendAddCreature :5300-5310)', () => {
    const p = packet((o) => { o.addU8(1); addCreature(o, { id: 0x40000002, name: 'Rat' }); });
    const { thing, stackPos } = protocol.map.parseTileAdd(p);
    expect(stackPos).toBe(1);
    expect(thing.kind === 'creature' && thing.creature.name).toBe('Rat');
    done(p);
  });

  it('0x6B turn: stackpos, U16 0x63, id, direction (sendCreatureTurn :4295-4315)', () => {
    const p = packet((o) => { o.addU8(1); o.addU16(0x63); o.addU32(9); o.addU8(3); });
    expect(protocol.map.parseTileTransform(p)).toEqual({ stackPos: 1, change: { kind: 'turn', creatureId: 9, direction: 3 } });
    done(p);
  });

  it('0x6B creature: stackpos + full creature block (sendUpdateTileCreature :5233-5252)', () => {
    const p = packet((o) => { o.addU8(1); addCreature(o, { known: true, id: 9 }); });
    const t = protocol.map.parseTileTransform(p);
    expect(t.stackPos).toBe(1);
    expect(t.change.kind === 'creature' && t.change.creature.id).toBe(9);
    done(p);
  });

  it('0x6B item: stackpos + item with fluid byte (sendUpdateTileItem :5194-5210)', () => {
    const p = packet((o) => { o.addU8(0); o.addU16(VIAL); o.addU8(2); });
    expect(protocol.map.parseTileTransform(p)).toEqual({ stackPos: 0, change: { kind: 'item', item: { id: VIAL, count: 2 } } });
    done(p);
  });

  it('0x69 tile replace: description + 0x00 0xFF, or 0x01 0xFF when empty (sendUpdateTile :5254-5277)', () => {
    const full = packet((o) => { o.addU16(GRASS); addCreature(o, { known: true, id: 9 }); o.addU8(0); o.addU8(0xff); });
    const tile = protocol.map.parseTileReplace(full, { x: 100, y: 100, z: 7 });
    expect(tile?.items).toEqual([{ id: GRASS }]);
    expect(tile?.creatures.map((c) => c.id)).toEqual([9]);
    done(full);
    const empty = packet((o) => { o.addU8(1); o.addU8(0xff); });
    expect(protocol.map.parseTileReplace(empty, { x: 1, y: 1, z: 7 })).toBeNull();
    done(empty);
  });

  it('0x64 underground description: 5 floors, shared skip counter (GetMapDescription :2360-2406)', () => {
    // z=8: floors 6..10 of 18×14 cells. Floor 6 (offset +2) has a tile at
    // its first cell; the 1259 empties after it exercise the 0xFF 0xFF runs.
    const p = packet((o) => writeMapArea(o, 5, 18, 14, (f, x, y) =>
      f === 0 && x === 0 && y === 0 ? (t) => { t.addU16(GRASS); t.addU16(WALL); } : null));
    const tiles = protocol.map.parseDescription(p, 92, 94, 109, 107, 8);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ x: 94, y: 96, z: 6, items: [{ id: GRASS }, { id: WALL }] });
    done(p);
  });
});

describe('8.6 player state', () => {
  it('0xA0 stats: 32 bytes, U32 health/mana, capacity in hundredths (AddPlayerStats :7158-7230)', () => {
    const p = packet((o) => {
      o.addU32(1850); o.addU32(1900); // health, maxHealth (U32)
      o.addU32(123456); // free capacity, hundredths of oz
      o.addU32(4_200_000); // experience
      o.addU16(85); o.addU8(42); // level, level%
      o.addU32(70000); o.addU32(80000); // mana, maxMana (U32)
      o.addU8(60); o.addU8(12); o.addU8(100); // magic level, %, soul
      o.addU16(2520); // stamina minutes
    });
    expect(p.bytesLeft).toBe(32);
    expect(protocol.player.parseStats(p)).toEqual({
      health: 1850, maxHealth: 1900, capacity: 1234, experience: 4_200_000, level: 85, levelPercent: 42,
      mana: 70000, maxMana: 80000, magicLevel: 60, magicLevelPercent: 12, soul: 100,
    });
    done(p);
  });

  it('0xA1 skills: 7 × (U8 level, U8 percent) (AddPlayerSkills :7232-7241)', () => {
    const p = packet((o) => { for (let i = 0; i < 7; i++) { o.addU8(10 + i); o.addU8(i); } });
    const s = protocol.player.parseSkills(p);
    expect(s.fist).toEqual({ level: 10, percent: 0 });
    expect(s.fishing).toEqual({ level: 16, percent: 6 });
    done(p);
  });

  it('0xA2 icons U16 (:3803), 0xA3 cancel target U32 (:4411), 0x0A self appear (:5320)', () => {
    const icons = packet((o) => o.addU16(0x4001));
    expect(protocol.player.parseIcons(icons)).toBe(0x4001);
    done(icons);
    const cancel = packet((o) => o.addU32(0));
    protocol.player.parseCancelTarget?.(cancel);
    done(cancel);
    const appear = packet((o) => { o.addU32(0x10000001); o.addU16(0x32); o.addU8(1); });
    expect(protocol.player.parseSelfAppear(appear)).toEqual({ creatureId: 0x10000001 });
    done(appear);
  });
});

describe('8.6 chat', () => {
  it('0xAA say: statement id, name, level, class 1, position (sendCreatureSay :4317-4355)', () => {
    const p = packet((o) => { o.addU32(0); o.addString('Trinity'); o.addU16(23); o.addU8(1); addPos(o, 100, 200, 7); o.addString('hi'); });
    expect(protocol.chat.parseSpeak(p)).toMatchObject({
      senderName: 'Trinity', level: 23, messageType: 'say', text: 'hi', position: { x: 100, y: 200, z: 7 },
    });
    done(p);
  });

  it('0xAA NPC private (class 5) has a position (npc.cpp:913 → sendCreatureSay)', () => {
    const p = packet((o) => { o.addU32(0); o.addString('Sam'); o.addU16(0); o.addU8(5); addPos(o, 1, 2, 7); o.addString('Hello'); });
    const msg = protocol.chat.parseSpeak(p);
    expect(msg).toMatchObject({ messageType: 'say', position: { x: 1, y: 2, z: 7 }, toPlayer: true });
    expect(msg).not.toHaveProperty('level');
    done(p);
  });

  it('0xAA what everybody hears is not marked as said to the player', () => {
    const p = packet((o) => { o.addU32(0); o.addString('Sam'); o.addU16(0); o.addU8(1); addPos(o, 1, 2, 7); o.addString('Fresh bread!'); });
    expect(protocol.chat.parseSpeak(p).toPlayer).toBeUndefined();
    done(p);
  });

  it('0xAA monster yell (class 20) maps to MonsterYell', () => {
    const p = packet((o) => { o.addU32(0); o.addString('Demon'); o.addU16(0); o.addU8(20); addPos(o, 1, 2, 7); o.addString('MUHAHA'); });
    expect(protocol.chat.parseSpeak(p).messageType).toBe('monsterYell');
    done(p);
  });

  it('0xAA channel (class 7): U16 channel id (sendToChannel :4357-4388)', () => {
    const p = packet((o) => { o.addU32(0); o.addString('Trinity'); o.addU16(85); o.addU8(7); o.addU16(5); o.addString('selling'); });
    expect(protocol.chat.parseSpeak(p)).toMatchObject({ messageType: 'channel', channelId: 5, text: 'selling' });
    done(p);
  });

  it('0xAA private (class 6): incrementing statement id, no position or channel (sendPrivateMessage :4390-4409)', () => {
    const p = packet((o) => { o.addU32(17); o.addString('Bob'); o.addU16(20); o.addU8(6); o.addString('psst'); });
    const msg = protocol.chat.parseSpeak(p);
    expect(msg).toMatchObject({ senderName: 'Bob', level: 20, messageType: 'privateFrom', text: 'psst' });
    expect(msg.position).toBeUndefined();
    expect(msg.channelId).toBeUndefined();
    done(p);
  });

  it('0xAA broadcast (class 12) and red channel (13) map to their kinds', () => {
    const b = packet((o) => { o.addU32(1); o.addString('GM'); o.addU16(0); o.addU8(12); o.addString('Server save'); });
    expect(protocol.chat.parseSpeak(b).messageType).toBe('broadcast');
    done(b);
    const r = packet((o) => { o.addU32(0); o.addString(''); o.addU16(0); o.addU8(13); o.addU16(0); o.addString('MOTD'); });
    expect(protocol.chat.parseSpeak(r)).toMatchObject({ messageType: 'channelRed', channelId: 0 });
    done(r);
  });

  it('0xB4 text message classes map to kinds (const.h:329-341)', () => {
    const cases: Array<[number, TextMessageKind]> = [
      [18, 'consoleRed'], [19, 'consoleOrange'], [20, 'consoleOrange'], [21, 'warning'], [22, 'eventAdvance'],
      [23, 'eventDefault'], [24, 'statusDefault'], [25, 'infoDescription'], [26, 'statusSmall'],
      [27, 'consoleBlue'], [17, 'unknown'],
    ];
    for (const [wire, kind] of cases) {
      const p = packet((o) => { o.addU8(wire); o.addString('x'); });
      expect(protocol.chat.parseTextMessage(p)).toEqual({ messageClass: kind, text: 'x' });
      done(p);
    }
    expect(protocol.chat.isMoveRefusal('statusSmall', 'There is not enough room.')).toBe(true);
    expect(protocol.chat.isMoveRefusal('statusSmall', 'You cannot take this object.')).toBe(true);
    expect(protocol.chat.isMoveRefusal('statusDefault', 'There is not enough room.')).toBe(false);
  });

  it('maps every 8.60 speak class to its kind (const.h:307-327)', () => {
    const cases: Array<[number, SpeakKind]> = [
      [1, 'say'], [2, 'whisper'], [3, 'yell'], [4, 'say'], [5, 'say'], [6, 'privateFrom'], [7, 'channel'],
      [8, 'channel'], [9, 'ruleViolationChannel'], [10, 'ruleViolationAnswer'], [11, 'ruleViolationContinue'],
      [12, 'broadcast'], [13, 'channelRed'], [14, 'privateRed'], [15, 'channelOrange'], [17, 'channelRedAnonymous'],
      [19, 'monsterSay'], [20, 'monsterYell'], [16, 'unknown'],
    ];
    for (const [wire, kind] of cases) expect(speakKind(wire)).toBe(kind);
  });

  it('builds 0x96 say packets with 8.60 classes (parseSay :2998-3054)', () => {
    expect([...protocol.chat.buildSay('hi').toUint8Array()]).toEqual([0x96, 1, 2, 0, 0x68, 0x69]);
    expect([...protocol.chat.buildWhisper('a').toUint8Array()].slice(0, 2)).toEqual([0x96, 2]);
    expect([...protocol.chat.buildYell('a').toUint8Array()].slice(0, 2)).toEqual([0x96, 3]);
    expect([...protocol.chat.buildChannelMessage(5, 'a').toUint8Array()]).toEqual([0x96, 7, 5, 0, 1, 0, 0x61]);
    expect([...protocol.chat.buildPrivateMessage('B', 'a').toUint8Array()]).toEqual([0x96, 6, 1, 0, 0x42, 1, 0, 0x61]);
    expect([...protocol.chat.buildRequestChannels().toUint8Array()]).toEqual([0x97]);
  });
});

describe('8.6 effects', () => {
  it('0x83 magic effect id is U16 (sendMagicEffect :4577-4596)', () => {
    const p = packet((o) => { addPos(o, 1, 2, 7); o.addU16(300); });
    expect(protocol.effects.parseMagicEffect(p)).toEqual({ x: 1, y: 2, z: 7, effectId: 300 });
    done(p);
  });

  it('0x85 distance shot missile id is U16 (sendDistanceShoot :4564-4575)', () => {
    const p = packet((o) => { addPos(o, 1, 2, 7); addPos(o, 3, 4, 7); o.addU16(42); });
    expect(protocol.effects.parseDistanceShot(p)).toMatchObject({ fromX: 1, toY: 4, missileId: 42 });
    done(p);
  });

  it('0x84 animated text (:6822) and 0x86 square (:3567) keep the 7.6 layouts', () => {
    const t = packet((o) => { addPos(o, 1, 2, 7); o.addU8(180); o.addString('15'); });
    expect(protocol.effects.parseAnimatedText(t)).toMatchObject({ color: 180, text: '15' });
    done(t);
    const s = packet((o) => { o.addU32(9); o.addU8(0); });
    expect(protocol.effects.parseCreatureSquare(s)).toEqual({ creatureId: 9, color: 0 });
    done(s);
  });
});

describe('8.6 windows and inventory', () => {
  it('0x6E container: the container item carries its count byte (sendContainer :3970-4013)', () => {
    const p = packet((o) => {
      o.addU8(0); o.addU16(GOLD); o.addU8(1); // a stackable container stand-in: count byte present
      o.addString('Backpack'); o.addU8(20); o.addU8(1);
      o.addU8(2); o.addU16(GOLD); o.addU8(100); o.addU16(WALL);
    });
    expect(protocol.containers.parseOpen(p)).toEqual({
      containerId: 0, containerItemId: GOLD, name: 'Backpack', capacity: 20, hasParent: true,
      items: [{ id: GOLD, count: 100 }, { id: WALL }],
    });
    done(p);
  });

  it('0x70/0x71/0x72 container item ops: no slot on add, U8 slot otherwise (:5645-5692)', () => {
    const add = packet((o) => { o.addU8(1); o.addU16(GOLD); o.addU8(3); });
    expect(protocol.containers.parseAddItem(add)).toEqual({ containerId: 1, item: { id: GOLD, count: 3 } });
    done(add);
    const upd = packet((o) => { o.addU8(1); o.addU8(4); o.addU16(WALL); });
    expect(protocol.containers.parseUpdateItem(upd)).toEqual({ containerId: 1, slot: 4, item: { id: WALL } });
    done(upd);
    const rem = packet((o) => { o.addU8(1); o.addU8(4); });
    expect(protocol.containers.parseRemoveItem(rem)).toEqual({ containerId: 1, slot: 4 });
    done(rem);
  });

  it('0x78/0x79 inventory (sendInventoryItem :5546-5562)', () => {
    const set = packet((o) => { o.addU8(10); o.addU16(GOLD); o.addU8(50); });
    expect(protocol.inventory.parseSet(set)).toEqual({ slot: 10, item: { id: GOLD, count: 50 } });
    done(set);
    expect(protocol.inventory.parseClear(packet((o) => o.addU8(3)))).toEqual({ slot: 3 });
  });

  it('0x96 text window adds a date string (sendTextWindow :5694-5725)', () => {
    const p = packet((o) => { o.addU32(77); o.addU16(WALL); o.addU16(512); o.addString('Dear diary'); o.addString('Trinity'); o.addString('10/12/2026'); });
    expect(protocol.textWindows.parseTextWindow(p)).toEqual({ windowId: 77, itemId: WALL, maxLength: 512, text: 'Dear diary', writer: 'Trinity' });
    done(p);
  });

  it('0x97 house window (sendHouseWindow :5740-5748)', () => {
    const p = packet((o) => { o.addU8(0); o.addU32(3); o.addString('Bob'); });
    expect(protocol.textWindows.parseHouseWindow(p)).toEqual({ listId: 0, windowId: 3, text: 'Bob' });
    done(p);
  });

  it('0x7D/0x7E trade offer (sendTradeItemRequest :4241-4278)', () => {
    const p = packet((o) => { o.addString('Bob'); o.addU8(2); o.addU16(WALL); o.addU16(GOLD); o.addU8(9); });
    expect(protocol.trade.parseOffer(p)).toEqual({ name: 'Bob', items: [{ id: WALL }, { id: GOLD, count: 9 }] });
    done(p);
  });

  it('0xD2 VIP entry (sendVIP :6812-6820)', () => {
    const p = packet((o) => { o.addU32(12); o.addString('Bob'); o.addU8(1); });
    expect(protocol.vip.parseState(p)).toEqual({ guid: 12, name: 'Bob', online: true });
    done(p);
  });
});

describe('8.6 outfits', () => {
  it('0xC8 window: outfit, U16 count, (lookType, name, addons)…, U8 mounts (sendOutfitWindow :5750-5884)', () => {
    const p = packet((o) => {
      addOutfit(o, { lookType: 128, head: 1, body: 2, legs: 3, feet: 4, addons: 0, mount: 0 });
      o.addU16(3);
      for (const [look, name, addons] of [[128, 'Citizen', 3], [129, 'Hunter', 0], [133, 'Summoner', 1]] as const) {
        o.addU16(look); o.addString(name); o.addU8(addons);
      }
      o.addU8(1); o.addU16(368); o.addString('Widow Queen');
    });
    expect(protocol.outfits.parseWindow(p)).toEqual({
      current: { lookType: 128, head: 1, body: 2, legs: 3, feet: 4, addons: 0, mount: 0 },
      choices: [
        { lookType: 128, name: 'Citizen', addons: 3 }, { lookType: 129, name: 'Hunter', addons: 0 }, { lookType: 133, name: 'Summoner', addons: 1 },
      ],
      canApply: true,
    });
    done(p);
  });

  it('0xD3 set outfit: U16 lookType, 4 colors, addons, U16 mount (parseSetOutfit :2592-2624)', () => {
    const out = protocol.outfits.set({ lookType: 0x0181, head: 1, body: 2, legs: 3, feet: 4, addons: 3, mount: 0x0170 });
    expect([...out.toUint8Array()]).toEqual([0xd3, 0x81, 0x01, 1, 2, 3, 4, 3, 0x70, 0x01]);
    expect([...protocol.outfits.request().toUint8Array()]).toEqual([0xd2]);
  });
});

describe('8.6 client packets shared with 7.6 (parsePacketOnDispatcher :1735-2124)', () => {
  it('autowalk ends right after the directions (parseAutoWalk :2541-2590)', () => {
    // N, E, S, W → 3, 1, 7, 5
    expect([...protocol.movement.buildAutoWalk([0, 1, 2, 3]).toUint8Array()]).toEqual([0x64, 4, 3, 1, 7, 5]);
  });

  it('attack is U32 creature id only (parseAttack :3056-3068)', () => {
    expect([...protocol.actions.buildAttack(0x40000001).toUint8Array()]).toEqual([0xa1, 1, 0, 0, 0x40]);
  });

  it('use item: pos, U16 id, U8 stackpos, U8 index (parseUseItem :2675)', () => {
    expect([...protocol.actions.buildUseItem({ x: 1, y: 2, z: 7 }, WALL, 1, 0).toUint8Array()])
      .toEqual([0x82, 1, 0, 2, 0, 7, WALL & 0xff, WALL >> 8, 1, 0]);
  });
});
