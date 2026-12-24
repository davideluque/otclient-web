import { afterAll, beforeAll, expect, it } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/8.6/GameProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { DatAttr, type DatFile, type ThingType } from '../lib/dat';
import type { MapCreature, MapTile } from '../lib/net/common/types';

beforeAll(() => setItemWireFlags({
  signature: 0, itemCount: 0, creatureCount: 0, effectCount: 0, missileCount: 0,
  items: [], creatures: [], effects: [], missiles: [],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());

const GROUND = 100, LADDER = 101, BLOOD = 102, DRY = 103, DOORFRAME = 104, RAT = 105, BONES = 106, GOLD = 107;
const attrs: [number, DatAttr][] = [[GROUND, DatAttr.Ground], [LADDER, DatAttr.OnBottom], [BLOOD, DatAttr.OnBottom],
  [DRY, DatAttr.OnBottom], [DOORFRAME, DatAttr.OnTop], [RAT, DatAttr.Container], [BONES, DatAttr.Container], [GOLD, DatAttr.Pickupable]];
const at = { x: 100, y: 200, z: 7 };

function tileWith(items: number[], creatures: number[] = []) {
  const world = new GameWorld(new GameProtocol());
  world.setDatIndex(new Map(attrs.map(([id, attr]) => [id, { id, attrs: new Map([[attr, true]]) } as unknown as ThingType])));
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  const top = items.filter(id => id < RAT), down = items.filter(id => id >= RAT);
  const things: MapTile['things'] = [
    ...top.map(id => ({ kind: 'item' as const, item: { id } })),
    ...creatures.map(id => ({ kind: 'creature' as const, creature: { id, health: 100 } as MapCreature })),
    ...down.map(id => ({ kind: 'item' as const, item: { id } })),
  ];
  const tile: MapTile = { ...at, things, items: things.flatMap(t => t.kind === 'item' ? [t.item] : []), creatures: things.flatMap(t => t.kind === 'creature' ? [t.creature] : []) };
  // @ts-expect-error private state
  world.tiles.set(tile);
  const send = (opcode: number, stackPos: number, id?: number) => {
    const out = new OutputPacket();
    out.addU8(opcode);
    out.addPosition(at.x, at.y, at.z);
    out.addU8(stackPos);
    if (id !== undefined) out.addU16(id);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };
  return {
    add: (stackPos: number, id: number) => send(0x6a, stackPos, id),
    change: (stackPos: number, id: number) => send(0x6b, stackPos, id),
    remove: (stackPos: number) => send(0x6c, stackPos),
    stack: () => world.getTile(at.x, at.y, at.z)?.things.map(t => t.kind === 'item' ? t.item.id : 'c' + t.creature.id),
  };
}

it('keeps a ladder while the blood under it dries and goes', () => {
  const tile = tileWith([GROUND, LADDER]);
  tile.add(1, BLOOD);
  expect(tile.stack()).toEqual([GROUND, BLOOD, LADDER]);
  tile.change(1, DRY);
  expect(tile.stack()).toEqual([GROUND, DRY, LADDER]);
  tile.remove(1);
  expect(tile.stack()).toEqual([GROUND, LADDER]);
});

it('keeps a ladder with creatures and more things on its tile', () => {
  const tile = tileWith([GROUND, LADDER, DOORFRAME, GOLD], [7, 8]);
  tile.add(1, BLOOD);
  tile.remove(5); // The second creature dies…
  tile.add(5, RAT); // …and leaves its body.
  expect(tile.stack()).toEqual([GROUND, BLOOD, LADDER, DOORFRAME, 'c7', RAT, GOLD]);
  tile.change(1, DRY);
  tile.change(5, BONES);
  tile.remove(5);
  tile.remove(1);
  expect(tile.stack()).toEqual([GROUND, LADDER, DOORFRAME, 'c7', GOLD]);
});
