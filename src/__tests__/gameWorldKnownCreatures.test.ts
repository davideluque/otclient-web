import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import type { DatFile } from '../lib/dat';

// Plain items only — an empty dat is the honest setup.
beforeAll(() => setItemWireFlags({
  signature: 0, itemCount: 0, creatureCount: 0, effectCount: 0, missileCount: 0,
  items: [], creatures: [], effects: [], missiles: [],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());

/**
 * KNOWN-form creatures (0x62) carry no name on the wire — the server
 * relies on the client remembering it from the original UNKNOWN add.
 * Floor changes re-describe the player as KNOWN (going down doesn't
 * even send a 0x6D), so dropping the remembered name on re-add is the
 * "my name disappears when I go down a floor" bug.
 */

function addKnownCreature(out: OutputPacket, id: number): void {
  out.addU16(0x0062); // KNOWN short form
  out.addU32(id);
  out.addU8(100);     // health
  out.addU8(2);       // direction
  out.addU8(128);     // lookType
  out.addU8(10); out.addU8(20); out.addU8(30); out.addU8(40);
  out.addU8(0); out.addU8(0); // light
  out.addU16(220);    // speed
  out.addU8(0); out.addU8(0); // skull + shield
}

function describeNamedTile(dispatcher: PacketDispatcher, id: number, name: string, removeKnown = 0, x = 50, z = 7, y = 50): void {
  const seed = new OutputPacket();
  seed.addU8(0x69);
  seed.addPosition(x, y, z);
  seed.addU16(100); // ground item
  seed.addU16(0x0061); // UNKNOWN long form
  seed.addU32(removeKnown);
  seed.addU32(id);
  seed.addString(name);
  seed.addU8(100); seed.addU8(2); // health + direction
  seed.addU8(128); seed.addU8(10); seed.addU8(20); seed.addU8(30); seed.addU8(40); // outfit
  seed.addU8(0); seed.addU8(0); // light
  seed.addU16(220); // speed
  seed.addU8(0); seed.addU8(0); // skull + shield
  seed.addU8(0); seed.addU8(0xff); // slot terminator
  dispatcher.dispatch(new InputPacket(seed.toArrayBuffer()));
}

function seedNamed(world: GameWorld, id: number, name: string): void {
  // @ts-expect-error private registry
  world.creatures.set(id, {
    id, name, x: 50, y: 50, z: 7,
    direction: 0, health: 100, speed: 220,
    outfit: { lookType: 128, head: 1, body: 2, legs: 3, feet: 4 },
  });
}

describe('KNOWN creature re-adds keep the remembered name', () => {
  it('via 0x6A TileAddThing', () => {
    const world = new GameWorld(new GameProtocol());
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    seedNamed(world, 77, 'Flash Ivan');

    const out = new OutputPacket();
    out.addU8(0x6a);
    out.addU16(60); out.addU16(60); out.addU8(7); // position
    addKnownCreature(out, 77);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(world.getCreature(77)?.name).toBe('Flash Ivan');
    expect(world.getCreature(77)?.x).toBe(60);
  });

  it('survives the full floor-change wire sequence: 0x6C remove, then KNOWN re-add', () => {
    // Going down from the surface, the server removes the player from the
    // old tile (0x6C) — which evicts the registry entry — and then the
    // 0xBF floor description re-adds them in KNOWN form with no name.
    // The remembered name must survive the eviction gap.
    const world = new GameWorld(new GameProtocol());
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);

    // Learn the name via a real UNKNOWN-form add on a described tile.
    describeNamedTile(dispatcher, 77, 'Flash Ivan');
    expect(world.getCreature(77)?.name).toBe('Flash Ivan');

    // The server removes the creature from the old tile (stack pos 1:
    // ground is 0, the creature came after it).
    const remove = new OutputPacket();
    remove.addU8(0x6c);
    remove.addU16(50); remove.addU16(50); remove.addU8(7);
    remove.addU8(1);
    dispatcher.dispatch(new InputPacket(remove.toArrayBuffer()));
    expect(world.getCreature(77)).toBeUndefined();

    // The floor description re-adds them one floor down, KNOWN form.
    const readd = new OutputPacket();
    readd.addU8(0x6a);
    readd.addU16(50); readd.addU16(51); readd.addU8(8);
    addKnownCreature(readd, 77);
    dispatcher.dispatch(new InputPacket(readd.toArrayBuffer()));

    expect(world.getCreature(77)?.name).toBe('Flash Ivan');
    expect(world.getCreature(77)?.z).toBe(8);
  });

  it('via 0x69 TileUpdate (the floor-change re-describe path)', () => {
    const world = new GameWorld(new GameProtocol());
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    seedNamed(world, 77, 'Flash Ivan');

    const out = new OutputPacket();
    out.addU8(0x69);
    out.addU16(61); out.addU16(61); out.addU8(8); // position
    out.addU16(100); // ground item
    addKnownCreature(out, 77);
    out.addU8(0); out.addU8(0xff); // slot terminator
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));

    expect(world.getCreature(77)?.name).toBe('Flash Ivan');
    expect(world.getCreature(77)?.z).toBe(8);
  });
});

it('evicts a creature that scrolls out of view and remembers its name when it returns', () => {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerX = 58;
  world.playerY = 50;
  world.playerZ = 7;
  describeNamedTile(dispatcher, 77, 'Flash Ivan');
  expect(world.getCreature(77)?.name).toBe('Flash Ivan');

  const east = new OutputPacket();
  east.addU8(0x66);
  east.addU16(0xff6f); // empty entering column (14 rows across eight floors)
  dispatcher.dispatch(new InputPacket(east.toArrayBuffer()));
  expect(world.getCreature(77)).toBeUndefined();
  expect(world.getTile(50, 50, 7)?.creatures).toHaveLength(0);
  expect(world.getTile(50, 50, 7)?.items[0]?.id).toBe(100);

  const west = new OutputPacket();
  west.addU8(0x68);
  west.addU16(0xff05); // same-floor column starts six tiles north
  west.addU16(100);
  addKnownCreature(west, 77);
  west.addU16(0xff69); // remaining 105 cells
  dispatcher.dispatch(new InputPacket(west.toArrayBuffer()));
  expect(world.getCreature(77)?.name).toBe('Flash Ivan');
});

it('forgets the identity nominated by the server while leaving its live tile intact', () => {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  describeNamedTile(dispatcher, 77, 'Flash Ivan');
  describeNamedTile(dispatcher, 78, 'Rat', 77, 51);
  expect(world.getTile(50, 50, 7)?.creatures[0]?.id).toBe(77);
  expect(world.getCreature(77)?.name).toBe('Flash Ivan');
  const removal = new OutputPacket();
  removal.addU8(0x6c);
  removal.addPosition(50, 50, 7);
  removal.addU8(1);
  dispatcher.dispatch(new InputPacket(removal.toArrayBuffer()));

  // Probe the dictionary separately from live visibility. The server would
  // normally supply a fresh long description after evicting this identity.
  const probe = new OutputPacket();
  probe.addU8(0x6a);
  probe.addPosition(50, 50, 7);
  addKnownCreature(probe, 77);
  dispatcher.dispatch(new InputPacket(probe.toArrayBuffer()));
  expect(world.getCreature(77)?.name).toBe('');
});

it('resolves a known creature on the entering north edge after a stair resync', async () => {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  world.playerX = 58;
  world.playerY = 56;
  world.playerZ = 5;
  describeNamedTile(dispatcher, 77, 'At the edge', 0, 51, 4, 51);
  const disappeared = new OutputPacket();
  disappeared.addU8(0x6c);
  disappeared.addPosition(51, 51, 4);
  disappeared.addU8(1);
  dispatcher.dispatch(new InputPacket(disappeared.toArrayBuffer()));
  describeNamedTile(dispatcher, 78, 'Eastern edge', 0, 68, 4, 56);
  const upstairs = new OutputPacket();
  upstairs.addU8(0xbe); // surface stairs keep the same eight floors
  upstairs.addU8(0x68); upstairs.addU16(0xff6f); // west, then north
  dispatcher.dispatch(new InputPacket(upstairs.toArrayBuffer()));
  expect(world.getCreature(78)?.name).toBe('Eastern edge');
  const north = new OutputPacket();
  north.addU8(0x65);
  north.addU16(0xff35); // 18 cells on each of floors 7, 6, 5
  north.addU16(100);
  addKnownCreature(north, 77); // first cell on floor 4
  north.addU16(0xff59);
  dispatcher.dispatch(new InputPacket(north.toArrayBuffer()));
  await Promise.resolve();
  expect([world.playerX, world.playerY, world.playerZ]).toEqual([58, 56, 4]);
  expect(world.getCreature(78)).toBeUndefined();
  expect(world.getTile(68, 56, 4)?.items[0]?.id).toBe(100);
  expect(world.getCreature(77)).toMatchObject({ name: 'At the edge', x: 50, y: 50, z: 4 });
});

describe('a creature missing from a 0x69 tile replacement is gone', () => {
  const replaceTile = (dispatcher: PacketDispatcher, write: (out: OutputPacket) => void): void => {
    const out = new OutputPacket();
    out.addU8(0x69);
    out.addPosition(50, 50, 7);
    write(out);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };
  const setup = (): { world: GameWorld; dispatcher: PacketDispatcher } => {
    const world = new GameWorld(new GameProtocol());
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    describeNamedTile(dispatcher, 77, 'Troll');
    return { world, dispatcher };
  };
  const corpseOnly = (out: OutputPacket): void => { out.addU16(100); out.addU16(200); out.addU8(0); out.addU8(0xff); };

  it('forgets a monster that died on a crowded tile', () => {
    const { world, dispatcher } = setup();
    expect(world.getCreature(77)?.name).toBe('Troll');
    const revision = world.creatureRevision;
    replaceTile(dispatcher, corpseOnly);
    expect(world.getCreature(77)).toBeUndefined();
    expect(world.creatureRevision).toBeGreaterThan(revision);
  });

  it('forgets it when the tile becomes empty', () => {
    const { world, dispatcher } = setup();
    replaceTile(dispatcher, (out) => { out.addU8(0x01); out.addU8(0xff); });
    expect(world.getCreature(77)).toBeUndefined();
  });

  it('keeps a creature that is still listed, one that moved on, and the player', () => {
    const { world, dispatcher } = setup();
    replaceTile(dispatcher, (out) => { out.addU16(100); addKnownCreature(out, 77); out.addU8(0); out.addU8(0xff); });
    expect(world.getCreature(77)?.name).toBe('Troll');
    world.getCreature(77)!.x = 51;
    replaceTile(dispatcher, corpseOnly);
    expect(world.getCreature(77)).toBeDefined();

    const self = setup();
    self.world.playerCreatureId = 77;
    replaceTile(self.dispatcher, corpseOnly);
    expect(self.world.getCreature(77)).toBeDefined();
  });
});
