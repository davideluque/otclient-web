import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { trackLootBodies } from '../lib/gamepad/lootBodies';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { InteractionsHandle } from '../lib/jamera/interactions';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapCreature } from '../lib/net/common/types';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';

const ME = 0x10000001, RAT = 0x40000001, BODY = 106;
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
  const interactions = { describeTile: (p: { x: number; y: number; z: number }) =>
    ({ use: world.getTile(p.x, p.y, p.z)?.items.some(item => item.id === BODY) ? 'open' : null, useTarget: { thingId: BODY, stackPos: 1 } }) };
  const bodies = trackLootBodies(world, interactions as unknown as InteractionsHandle, id => id >= RAT,
    combat as unknown as CombatBindingHandle);
  const send = (build: (p: OutputPacket) => void) => {
    const packet = new OutputPacket();
    build(packet);
    dispatcher.dispatch(new InputPacket(packet.toArrayBuffer()));
  };
  function monster(id: number, x: number, y = 50) {
    const creature = { id, name: 'Rat', health: 100, direction: 2, x, y, z: 7 } as MapCreature & WorldCreature;
    // @ts-expect-error private registry
    world.creatures.set(id, creature);
    // @ts-expect-error private registry
    world.tiles.set({ x, y, z: 7, items: [{ id: 100 }], creatures: [creature],
      things: [{ kind: 'item', item: { id: 100 } }, { kind: 'creature', creature }] });
  }
  const health = (id: number, percent: number) => send(p => { p.addU8(0x8c); p.addU32(id); p.addU8(percent); });
  /** The body falls under the monster, `signs` arrive, and the monster goes. */
  function fall(x: number, signs = () => {}, y = 50) {
    const tile = world.getTile(x, y, 7)!;
    tile.things.push({ kind: 'item', item: { id: BODY } });
    tile.items.push({ id: BODY });
    signs();
    send(p => { p.addU8(0x6c); p.addPosition(x, y, 7); p.addU8(1); });
  }
  const mark = (x: number, y = 50) => send(p => { p.addU8(0x83); p.addPosition(x, y, 7); p.addU16(252); });
  const number = (x: number, color = 215) => send(p => { p.addU8(0x84); p.addPosition(x, 50, 7); p.addU8(color); p.addString('5'); });
  const next = () => { bodies.update(now); return bodies.next(); };
  return { world, combat, bodies, monster, health, fall, mark, number, next };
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
    now += 5000; t.bodies.forget({ x: 51, y: 50, z: 7 }, now); t.mark(49);
    expect(t.next()).toBeNull();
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
    t.monster(RAT, 51); t.health(RAT, 0); t.number(50);
    t.world.onCreatureDied!({ ...t.world.getCreature(RAT)! });
    expect(t.next()).toBeNull();
  });
});

describe('which body', () => {
  const kill = (t: ReturnType<typeof setup>, id: number, x: number, y = 50) => { t.monster(id, x, y); t.health(id, 0); t.fall(x, () => t.mark(x, y), y); };

  it('is the newest beside the player, then the next, for ten seconds', () => {
    const t = setup('8.6');
    kill(t, RAT, 51); now += 1000;
    kill(t, RAT + 1, 49); now += 1000;
    kill(t, RAT + 2, 53);
    expect(t.next()).toMatchObject({ x: 49 });
    t.bodies.forget({ x: 49, y: 50, z: 7 }, now);
    expect(t.next()).toMatchObject({ x: 51 });
    t.world.playerX = 52;
    expect(t.next()).toMatchObject({ x: 53 });
    t.world.playerX = 50; now += 7999;
    expect(t.next()).toMatchObject({ x: 51 });
    now += 1;
    expect(t.next()).toBeNull();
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

  it('is not one that lies under somebody else\'s', () => {
    const t = setup('8.6');
    kill(t, RAT, 51);
    t.monster(RAT + 1, 51); t.health(RAT + 1, 0); now += 1000; t.fall(51);
    expect(t.next()).toBeNull();
  });

  it('stays calm for 0.3 seconds after every kill', () => {
    const t = setup('8.6');
    kill(t, RAT, 51); t.next();
    expect(t.bodies.calm(now + 299)).toBe(false);
    expect(t.bodies.calm(now + 300)).toBe(true);
  });
});
