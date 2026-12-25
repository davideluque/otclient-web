import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { isBodyItem } from '../lib/bodyItem';
import { trackLootBodies } from '../lib/gamepad/lootBodies';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { InteractionsHandle } from '../lib/jamera/interactions';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapCreature, MapTileItem } from '../lib/net/common/types';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';

const ME = 0x10000001, RAT = 0x40000001, BODY = 106, OLDER = 107, BAG = 108;
let now = 0;
beforeEach(() => { now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => vi.restoreAllMocks());

/** A real world fed with the server's packets; only its first tiles are put in place by hand. */
function setup(version: '7.6' | '8.6') {
  const world = new GameWorld(version === '7.6' ? new Protocol76() : new Protocol86());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  Object.assign(world, { playerCreatureId: ME, playerX: 50, playerY: 50, playerZ: 7 });
  const combat = { targetId: 0 };
  // The newest is the first in the list, as on the server.
  let onlyTop = false;
  const interactions = { containersOn: (position: { x: number; y: number; z: number }) =>
    (world.getTile(position.x, position.y, position.z)?.items ?? []).filter(item => item.id === BODY || item.id === OLDER || item.id === BAG)
      .map((item, stackPos) => ({ position, thingId: item.id, stackPos, item })).slice(0, onlyTop ? 1 : undefined) };
  const bodies = trackLootBodies(world, interactions as unknown as InteractionsHandle, id => id >= RAT,
    combat as unknown as CombatBindingHandle, id => id !== BAG);
  const send = (build: (p: OutputPacket) => void) => {
    const packet = new OutputPacket();
    build(packet);
    dispatcher.dispatch(new InputPacket(packet.toArrayBuffer()));
  };
  function monster(id: number, x: number, y = 50) {
    const creature = { id, name: 'Rat', health: 100, direction: 2, x, y, z: 7 } as MapCreature & WorldCreature;
    // @ts-expect-error private registry
    world.creatures.set(id, creature);
    // What fell there before stays.
    const lying = (world.getTile(x, y, 7)?.things ?? []).filter(thing => thing.kind === 'item' && thing.item.id !== 100);
    // @ts-expect-error private registry
    world.tiles.set({ x, y, z: 7, items: [], creatures: [creature],
      things: [{ kind: 'item', item: { id: 100 } }, { kind: 'creature', creature }, ...lying] });
  }
  const health = (id: number, percent: number) => send(p => { p.addU8(0x8c); p.addU32(id); p.addU8(percent); });
  /** The body falls under the monster, `signs` arrive, and the monster goes. */
  function fall(x: number, signs = () => {}, y = 50) {
    const tile = world.getTile(x, y, 7)!;
    const item = { id: BODY };
    tile.things.splice(2, 0, { kind: 'item', item });
    signs();
    send(p => { p.addU8(0x6c); p.addPosition(x, y, 7); p.addU8(1); });
  }
  const mark = (x: number, y = 50) => send(p => { p.addU8(0x83); p.addPosition(x, y, 7); p.addU16(252); });
  const number = (x: number, color = 215) => send(p => { p.addU8(0x84); p.addPosition(x, 50, 7); p.addU8(color); p.addString('5'); });
  /** Where the first body to loot lies, when it is calm. */
  const next = () => { bodies.update(now); return bodies.danger(now) ? null : bodies.reachable()[0]?.body.position ?? null; };
  const all = () => { bodies.update(now); return bodies.reachable(); };
  return { world, combat, bodies, monster, health, fall, mark, number, next, all, send, onlyTop: () => { onlyTop = true; } };
}

describe('8.60, where the server marks the bodies a player may loot', () => {
  it('offers a marked body and never an unmarked one, not even of the own target', () => {
    const t = setup('8.6');
    t.monster(RAT, 51); t.combat.targetId = RAT; t.next();
    t.health(RAT, 0); t.fall(51); t.combat.targetId = 0;
    expect(t.next()).toBeNull();
    t.monster(RAT + 1, 49); t.health(RAT + 1, 0); t.fall(49, () => t.mark(49));
    expect(t.next()).toMatchObject({ x: 49 });
  });

  it('accepts the mark just after the monster left, but not the one everybody sees later', () => {
    const t = setup('8.6');
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51);
    expect(t.next()).toBeNull();
    now += 20; t.mark(51);
    expect(t.next()).toMatchObject({ x: 51 });
    t.monster(RAT + 1, 49); t.health(RAT + 1, 0); t.fall(49);
    now += 5000; t.mark(49);
    expect(t.all().map(({ body }) => body.position.x)).toEqual([51]);
  });
});

describe('7.6, where the server says nothing about bodies', () => {
  it('counts the target, also when the dead monster stands there for a while first', () => {
    const t = setup('7.6');
    t.monster(RAT, 51); t.combat.targetId = RAT; t.next();
    t.health(RAT, 0); t.combat.targetId = 0;
    now += 1400; t.next(); t.fall(51);
    expect(t.next()).toMatchObject({ x: 51 });
  });

  it('counts a kill that gave the player experience, and no one else\'s', () => {
    const t = setup('7.6');
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51, () => t.number(48));
    expect(t.next()).toBeNull();
    now += 1000;
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51, () => t.number(50, 180));
    expect(t.next()).toBeNull();
    now += 1000;
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51, () => t.number(50));
    expect(t.next()).toMatchObject({ x: 51 });
  });

  it('ignores a monster that walked off, and one that left no body', () => {
    const t = setup('7.6');
    t.monster(RAT, 51); t.fall(51, () => t.number(50)); // Still healthy: it only moved away.
    expect(t.next()).toBeNull();
    t.monster(RAT, 49); t.health(RAT, 0); t.number(50);
    t.world.onCreatureDied!({ ...t.world.getCreature(RAT)! });
    expect(t.next()).toBeNull();
  });
});

describe('which body', () => {
  const kill = (t: ReturnType<typeof setup>, id: number, x: number, y = 50) => { t.monster(id, x, y); t.health(id, 0); t.fall(x, () => t.mark(x, y), y); };

  it('is every own one beside the player, from west to east, for a minute', () => {
    const t = setup('8.6');
    kill(t, RAT, 51); now += 1000;
    kill(t, RAT + 1, 49); now += 1000;
    kill(t, RAT + 2, 53);
    expect(t.all().map(({ body }) => body.position.x)).toEqual([49, 51]);
    t.bodies.forget(t.all()[0].body);
    expect(t.all().map(({ body }) => body.position.x)).toEqual([51]);
    t.world.playerX = 52;
    expect(t.all().map(({ body }) => body.position.x)).toEqual([51, 53]);
    t.world.playerX = 50; now += 57_999;
    expect(t.all()).toHaveLength(1);
    now += 1;
    expect(t.all()).toHaveLength(0);
  });

  it('is each of several on one tile, the newest first, also after one of them decays', () => {
    const t = setup('8.6');
    kill(t, RAT, 51); kill(t, RAT + 1, 51); kill(t, RAT + 2, 51);
    const before = t.all();
    expect(before.map(({ thing }) => thing.stackPos)).toEqual([0, 1, 2]);
    const tile = t.world.getTile(51, 50, 7)!;
    tile.items[tile.items.length - 1] = { id: OLDER };
    expect(t.all().map(({ body }) => body)).toEqual(before.map(({ body }) => body));
    t.bodies.forget(before[0].body);
    expect(t.all().map(({ thing }) => thing.stackPos)).toEqual([1, 2]);
  });

  it('waits for a living target and for any monster beside the player', () => {
    const t = setup('8.6');
    kill(t, RAT, 51);
    t.monster(RAT + 1, 49);
    expect(t.next()).toBeNull();
    t.monster(RAT + 1, 55); // Two tiles or more away: no reason to wait.
    expect(t.next()).not.toBeNull();
    t.combat.targetId = RAT + 1;
    expect(t.next()).toBeNull();
    t.health(RAT + 1, 0);
    expect(t.next()).not.toBeNull();
  });

  it('is never a bag that was left lying there, nor another body of the same kind', () => {
    const t = setup('8.6');
    kill(t, RAT, 51);
    const tile = t.world.getTile(51, 50, 7)!, [body] = t.all(), at = tile.items.indexOf(body.thing.item as MapTileItem);
    tile.items[at] = { id: BAG }; // The body was moved away; a bag lies there.
    expect(t.all()).toHaveLength(0);
    tile.items[at] = { id: BODY }; // The tile was sent again.
    expect(t.all()).toHaveLength(1);
    t.bodies.forget(body.body);
    tile.items[at] = { id: BODY };
    expect(t.all()).toHaveLength(0);
  });

  it('is the new one after another kill on the same tile, where only the top can be opened', () => {
    const t = setup('7.6');
    t.onlyTop();
    t.monster(RAT, 51); t.combat.targetId = RAT; t.next(); t.health(RAT, 0); t.fall(51);
    t.bodies.forget(t.all()[0].body);
    expect(t.all()).toHaveLength(0);
    t.monster(RAT + 1, 51); t.combat.targetId = RAT + 1; t.next(); t.health(RAT + 1, 0); t.fall(51);
    expect(t.all()).toHaveLength(1);
  });

  it('counts as the last kill also when the server marks it a moment later', () => {
    const t = setup('8.6');
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51);
    expect(t.bodies.lastKill).toBe(-Infinity);
    const fell = now;
    now += 20;
    t.mark(51); t.next();
    expect(t.bodies.lastKill).toBe(fell);
  });

  it('stays the same one for as long as it lies there, but is offered for a minute', () => {
    const t = setup('8.6');
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51, () => t.mark(51)); t.next();
    const [{ body, thing }] = t.all();
    now += 120_000;
    t.next();
    expect(t.all()).toHaveLength(0);
    expect(t.bodies.at(thing)).toBe(body);
  });

  it('that somebody else owns is found again after it decayed', () => {
    const t = setup('8.6');
    t.monster(RAT, 51); t.health(RAT, 0); t.fall(51);
    const tile = t.world.getTile(51, 50, 7)!, item = tile.items.find(other => other.id === BODY)!, position = { x: 51, y: 50, z: 7 };
    const first = t.bodies.at({ position, thingId: BODY, stackPos: 1, item });
    const older = { id: OLDER };
    tile.items[tile.items.indexOf(item)] = older;
    expect(t.bodies.at({ position, thingId: OLDER, stackPos: 1, item: older })).toBe(first);
    expect(t.all()).toHaveLength(0);
  });

  it('under somebody else\'s is still the player\'s own', () => {
    const t = setup('8.6');
    kill(t, RAT, 51);
    t.monster(RAT + 1, 51); t.health(RAT + 1, 0); now += 1000; t.fall(51);
    expect(t.all().map(({ thing }) => thing.stackPos)).toEqual([1]);
  });

  it('waits for an attacker from afar, also one that misses, until it is gone or silent for three seconds', () => {
    const t = setup('8.6');
    kill(t, RAT, 51);
    t.monster(RAT + 1, 54);
    const attack = () => t.send(p => { p.addU8(0x86); p.addU32(RAT + 1); p.addU8(0); });
    attack();
    expect(t.next()).toBeNull();
    now += 2999;
    expect(t.next()).toBeNull();
    now += 1;
    expect(t.next()).not.toBeNull();
    attack(); t.health(RAT + 1, 0);
    expect(t.next()).not.toBeNull();
  });
});

it('tells a body from a bag by its mark or its name, and says when it cannot', () => {
  expect([[true, null], [false, 'dead rat'], [false, 'slain skeleton'], [false, 'elemental ashes'], [false, 'bag'], [false, 'treasure chest'], [false, null]]
    .map(([marked, name]) => isBodyItem(marked as boolean, name as string | null))).toEqual([true, true, true, true, false, false, null]);
});
