import { describe, expect, it } from 'vitest';
import { buildLookAtPacket, buildLogoutPacket, buildMoveThingPacket, buildUseItemPacket, buildUseItemWithPacket, buildUseItemOnCreaturePacket, buildFollowPacket, buildRotateItemPacket, buildCancelMovePacket } from '../../lib/net/7.6/actionsProtocol';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../../lib/net/common/virtualPosition';

describe('actions packets', () => {
  it('LookAt is pos + spriteId + stackpos', () => {
    const b = buildLookAtPacket({ x: 0x1234, y: 0x5678, z: 7 }, 1987, 2).toUint8Array();
    expect([...b]).toEqual([0x8c, 0x34, 0x12, 0x78, 0x56, 7, 0xc3, 0x07, 2]);
  });

  it('UseItem is pos + spriteId + stackpos + index', () => {
    const b = buildUseItemPacket({ x: 1, y: 2, z: 7 }, 100, 0).toUint8Array();
    expect([...b]).toEqual([0x82, 1, 0, 2, 0, 7, 100, 0, 0, 0]);
  });

  it('Logout is the bare opcode', () => {
    expect([...buildLogoutPacket().toUint8Array()]).toEqual([0x14]);
  });
});

describe('buildUseItemWithPacket', () => {
  it('is opcode + from triple + to triple, virtual positions included', () => {
    const b = buildUseItemWithPacket(
      containerSlotPosition(2, 1), 3031, 1,
      { x: 100, y: 200, z: 7 }, 1987, 0,
    ).toUint8Array();
    expect([...b]).toEqual([
      0x83,
      0xff, 0xff, 0x42, 0x00, 0x01, // from: container 2, slot 1
      0xd7, 0x0b, // fromSpriteId 3031
      0x01, // fromStackpos = slot
      0x64, 0x00, 0xc8, 0x00, 0x07, // to: map tile
      0xc3, 0x07, // toSpriteId 1987
      0x00, // toStackpos
    ]);
  });
});

describe('buildUseItemOnCreaturePacket', () => {
  it('is 0x84 + source triple + u32 creature id (parseBattleWindow)', () => {
    const b = buildUseItemOnCreaturePacket(containerSlotPosition(2, 1), 3031, 1, 0x40000123).toUint8Array();
    expect([...b]).toEqual([
      0x84,
      0xff, 0xff, 0x42, 0x00, 0x01,
      0xd7, 0x0b,
      0x01,
      0x23, 0x01, 0x00, 0x40,
    ]);
  });
});

describe('buildMoveThingPacket', () => {
  it('builds a map tile → container slot move byte-for-byte', () => {
    const bytes = buildMoveThingPacket(
      { x: 0x1234, y: 0x5678, z: 7 }, // ground tile
      1987,
      2, // wire stackpos on the tile
      containerSlotPosition(3, 0),
      1,
    ).toUint8Array();
    expect(Array.from(bytes)).toEqual([
      0x78, // ThrowItem
      0x34, 0x12, 0x78, 0x56, 0x07, // from: U16 x, U16 y, U8 z (LE)
      0xc3, 0x07, // spriteId 1987
      0x02, // fromStackpos
      0xff, 0xff, 0x43, 0x00, 0x00, // to: container 3, slot 0
      0x01, // count — 1 for a plain item
    ]);
  });

  it('builds a container slot → backpack equipment slot move with the stack count', () => {
    const bytes = buildMoveThingPacket(
      containerSlotPosition(1, 4),
      3031,
      4, // container fromStackpos = the slot
      inventorySlotPosition(PLAYER_BACKPACK_SLOT),
      57,
    ).toUint8Array();
    expect(Array.from(bytes)).toEqual([
      0x78,
      0xff, 0xff, 0x41, 0x00, 0x04, // from: container 1, slot 4
      0xd7, 0x0b, // spriteId 3031
      0x04,
      0xff, 0xff, 0x03, 0x00, 0x00, // to: equipment slot 3 (backpack)
      0x39, // count 57
    ]);
  });
});

it('offers only an unambiguous visible ground source for direct use', async () => {
  const {groundUseStack} = await import('../../lib/net/7.6/actionsProtocol');
  // IDs are their stack priority for the purposes of this test.
  const orderOf=(id:number)=>id;
  const resolve=(...orders:number[])=>{
    const items=orders.map(id=>({id}));
    return groundUseStack({x:1,y:1,z:7,items,creatures:[],things:items.map(item=>({kind:'item',item}))},orderOf);
  };
  expect(resolve(0)).toBeNull();
  expect(resolve(0,2)).toBe(1);          // A ladder alone is unambiguous.
  expect(resolve(0,2,4)).toBeNull();     // The ladder may have a server action.
  expect(resolve(0,3,4,4)).toBe(2);      // First down item, never a buried one.
  expect(resolve(0,1,3)).toBe(2);        // Last top item when no down item is present.
  expect(resolve(0,...Array(9).fill(3))).toBeNull(); // A full stack can omit its down section.
});

it('picks the ground-use object the way Game::internalGetThing(STACKPOS_USEITEM) does', async () => {
  const {groundUseStack} = await import('../../lib/net/7.6/actionsProtocol');
  // id = 10 * topOrder + n; ids ending in 1 have a server action.
  const orderOf = (id: number) => Math.floor(id / 10);
  const hasScript = (id: number) => id % 10 === 1;
  const resolve = (...ids: number[]) => {
    const items = ids.map(id => ({id}));
    return groundUseStack({x:1,y:1,z:7,items,creatures:[],things:items.map(item=>({kind:'item',item}))},orderOf,hasScript);
  };
  expect(resolve(0,21,40)).toBe(1);       // A scripted ladder beats the item lying on it.
  expect(resolve(0,20,40)).toBe(2);       // An unscripted empty bush yields to its berries.
  expect(resolve(0,20,21,40)).toBe(2);    // The top bottom object decides, as Tile::getItemByTopOrder.
  expect(resolve(0,21,20,40)).toBe(3);    // The top one has no script: the down item.
  expect(resolve(0,20)).toBe(1);          // A sign alone: the last top item.
  expect(resolve(0,10,30)).toBe(2);
  expect(resolve(0,40,41)).toBe(1);       // The first down item (the newest).
  expect(resolve(0)).toBeNull();
});

describe('follow / rotate / cancel packets (protocol76.cpp parseFollow, parseRotateItem, parseCancelMove)', () => {
  it('Follow is 0xA2 + U32 creature id', () => {
    expect([...buildFollowPacket(0x40000001).toUint8Array()]).toEqual([0xa2, 1, 0, 0, 0x40]);
  });

  it('Follow with id 0 clears following', () => {
    expect([...buildFollowPacket(0).toUint8Array()]).toEqual([0xa2, 0, 0, 0, 0]);
  });

  it('RotateItem is 0x85 + pos + U16 spriteId + stackpos', () => {
    const b = buildRotateItemPacket({ x: 0x1234, y: 0x5678, z: 7 }, 1987, 2).toUint8Array();
    expect([...b]).toEqual([0x85, 0x34, 0x12, 0x78, 0x56, 7, 0xc3, 0x07, 2]);
  });

  it('CancelMove is the bare 0xBE opcode', () => {
    expect([...buildCancelMovePacket().toUint8Array()]).toEqual([0xbe]);
  });
});
