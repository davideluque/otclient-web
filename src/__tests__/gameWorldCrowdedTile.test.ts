import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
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

const ME = 1, OTHER = 2;
const creature = (id: number) => ({
  id, name: `c${id}`, health: 100, direction: 0,
  outfit: { lookType: 21, head: 0, body: 0, legs: 0, feet: 0 }, lightLevel: 0, lightColor: 0, speed: 134,
}) as MapCreature;

/** Two neighbouring tiles with one creature each, as the server sees them after the map description. */
function setup(protocol: Protocol76 | Protocol86, meAt: number, otherAt: number) {
  const world = new GameWorld(protocol);
  world.setDatIndex(new Map([[100, { attrs: new Map([[DatAttr.Ground, 150]]) } as unknown as ThingType]]));
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerCreatureId = ME;
  world.playerX = meAt; world.playerY = 200; world.playerZ = 7;
  for (const [id, x] of [[ME, meAt], [OTHER, otherAt]]) {
    const mc = creature(id), item = { id: 100 };
    const tile: MapTile = { x, y: 200, z: 7, things: [{ kind: 'item', item }, { kind: 'creature', creature: mc }], items: [item], creatures: [mc] };
    // @ts-expect-error private state
    world.tiles.set(tile);
    // @ts-expect-error private registry
    world.creatures.set(id, { ...mc, x, y: 200, z: 7 });
  }
  const move = (from: number, stack: number, to: number) => {
    const out = new OutputPacket();
    out.addU8(0x6d);
    out.addPosition(from, 200, 7);
    out.addU8(stack);
    out.addPosition(to, 200, 7);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };
  return { world, move, at: (id: number) => world.getCreature(id)?.x, on: (x: number) => world.getTile(x, 200, 7)?.creatures.map(c => c.id) };
}

// The stack position of whoever arrived last on a tile with ground and one creature.
describe.each([
  { version: '7.6', protocol: () => new Protocol76(), last: 1, order: [OTHER, ME] },
  { version: '8.6', protocol: () => new Protocol86(), last: 2, order: [ME, OTHER] },
])('two creatures on one tile, $version', ({ protocol, last, order }) => {
  it('keeps the player in place when someone steps onto their tile and off again', () => {
    const { world, move, at, on } = setup(protocol(), 100, 101);
    move(101, 1, 100);
    expect(on(100)).toEqual(order);
    move(100, last, 101);
    expect([at(ME), at(OTHER), world.playerX]).toEqual([100, 101, 100]);
    expect(on(100)).toEqual([ME]);
  });

  it('moves the player, not the other one, when they step off a shared tile', () => {
    const { move, at, on } = setup(protocol(), 101, 100);
    move(101, 1, 100);
    move(100, last, 101);
    expect([at(ME), at(OTHER)]).toEqual([101, 100]);
    expect(on(100)).toEqual([OTHER]);
  });
});
