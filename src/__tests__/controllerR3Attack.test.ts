// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { bindControllerWorld } from '../lib/gamepad/worldControls';
import { bindCombat } from '../lib/jamera/combatBinding';
import { GameWorld } from '../lib/GameWorld';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { InteractionsHandle, TileActions } from '../lib/jamera/interactions';

/** The real choice of targets and the real R3 rule, on a stand-in for the map (#946). */
const A = 0x40000001, B = 0x40000002, C = 0x40000003, D = 0x40000004, NPC = 0x80000001, SELF = 0x10000001;
beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] }));
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

const names: Record<number, string> = { [A]: 'Rat', [B]: 'Wolf', [C]: 'Cyclops', [D]: 'Dragon', [NPC]: 'Sam' };
function play(places: Record<number, readonly [x: number, y: number]>, tiles: Record<string, Partial<TileActions>> = {}) {
  const creatures = Object.entries(places).map(([id, [x, y]]) => ({ id: Number(id), name: names[Number(id)], x: 100 + x, y: 100 + y, z: 7, health: 100 }));
  const world = Object.assign(new GameWorld(new GameProtocol()), {
    playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7, getAllCreatures: () => creatures,
    getCreature: (id: number) => id === SELF ? { id, direction: 1 } : creatures.find(c => c.id === id),
  }) as unknown as GameWorld;
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game', send: () => true } as unknown as GameClient;
  const combat = bindCombat(client, world, true);
  const useTile = vi.fn<InteractionsHandle['useTile']>(() => true);
  const describeTile = (p: { x: number; y: number }) => ({ inReach: true, use: null, canPickUp: false, canUseWith: false, canLook: true,
    creatureId: creatures.find(c => c.x === p.x && c.y === p.y && c.health > 0)?.id ?? null, ...tiles[(p.x - 100) + ',' + (p.y - 100)] }) as TileActions;
  const interactions = { describeTile, useTile, containersOn: () => [], cancelArmed() {} } as unknown as InteractionsHandle;
  const controls = bindControllerWorld(new Container(), world, interactions, protocol.creature.isMonsterId, combat,
    undefined, undefined, undefined, protocol.creature.isPlayerId);
  const prompt = (holds = false) => controls.update(true, binding => binding === 'action:use' ? 'R3' : holds ? 'Hold R3' : '', false, performance.now());
  const move = (id: number, x: number, y: number) => { Object.assign(creatures.find(c => c.id === id)!, { x: 100 + x, y: 100 + y }); world.creatureRevision++; };
  return {
    combat, useTile, prompt, move, creatures, controls,
    /** The server refuses the attack, or the target died: the same packet. */
    refuse: () => dispatcher.dispatch(new InputPacket(new Uint8Array([protocol.serverOpcodes.CancelTarget]).buffer)),
    kill(id: number) { creatures.find(c => c.id === id)!.health = 0; world.creatureRevision++; },
    attack() { combat.attackNextMonster(); vi.advanceTimersByTime(200); return combat.targetId; },
    r3() { controls.press(); controls.use(); vi.advanceTimersByTime(200); return combat.targetId; },
    wait: (ms: number) => vi.advanceTimersByTime(ms),
    end() { controls.destroy(); combat.destroy(); },
  };
}
const body: Partial<TileActions> = { use: 'open', useVerb: 'Open', useTarget: { thingId: 9, stackPos: 1 } };
const climb: Partial<TileActions> = { use: 'use', useVerb: 'Climb', useTarget: { thingId: 9, stackPos: 1 }, items: { use: { id: 9 } } };
const door: Partial<TileActions> = { use: 'use', useVerb: 'Open', useTarget: { thingId: 9, stackPos: 1 }, items: { use: { id: 9 } } };

describe('Attack with monsters around', () => {
  it('attacks the nearest first, wherever the player looks', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.wait(400);
    expect(t.prompt()).toBe('');
    expect(t.r3()).toBe(0);
    expect(t.attack()).toBe(A);
    expect(t.attack()).toBe(B);
    t.end();
  });

  it('gives each of three moving monsters its turn before one comes back', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0] });
    expect(t.attack()).toBe(A);
    t.move(A, -2, 0); t.move(B, 0, 1);
    expect(t.attack()).toBe(B);
    t.move(A, -1, 0); t.move(B, 0, 2); // The rat is nearest again: by distance alone it would be its turn.
    expect(t.attack()).toBe(C);
    expect([t.attack(), t.attack(), t.attack()]).toEqual([A, B, C]);
    t.end();
  });

  it('takes the one in front first when it is as due as the others', () => {
    const t = play({ [A]: [-1, 0], [B]: [1, 0], [C]: [0, 1] });
    expect(t.attack()).toBe(B);
    expect(t.attack()).toBe(A);
    expect(t.attack()).toBe(C);
    t.end();
  });

  it('starts with the nearest again after a while, and after a kill', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0] });
    t.attack(); t.attack();
    t.wait(4000);
    expect(t.attack()).toBe(A);
    t.creatures.find(c => c.id === A)!.health = 0;
    t.wait(1000);
    expect(t.combat.targetId).toBe(0);
    expect(t.attack()).toBe(B);
    t.end();
  });

  it('goes on to the next when the server refuses the nearest', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    expect(t.attack()).toBe(A);
    t.refuse();
    expect(t.combat.targetId).toBe(0);
    expect(t.attack()).toBe(B);
    t.end();
    const alone = play({ [A]: [-1, 0] });
    alone.attack(); alone.refuse(); alone.wait(600);
    expect(alone.attack()).toBe(A); // Nothing else to attack: it can be tried again.
    alone.end();
  });

  it('attacks nothing by itself after a kill, and starts with the nearest again', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0], [D]: [0, 6] });
    t.attack(); t.attack();
    expect(t.attack()).toBe(C);
    t.kill(C);
    t.wait(600);
    expect(t.combat.targetId).toBe(0);
    expect(t.attack()).toBe(A); // Not the one far away, which had no turn yet.
    t.end();
  });

  it('goes back through the same order with Previous target', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0] });
    const step = (by: 1 | -1) => { t.combat.attackNextMonster(by); return t.combat.targetId; };
    expect([step(1), step(-1), step(-1), step(-1)]).toEqual([A, C, B, A]);
    expect([step(1), step(-1), step(1), step(1)]).toEqual([B, A, B, C]);
    t.end();
  });

  it('never stops the attack', () => {
    const t = play({ [A]: [1, 0] });
    expect([t.attack(), t.attack(), t.attack()]).toEqual([A, A, A]);
    t.wait(1000);
    expect(t.attack()).toBe(A);
    t.end();
  });
});

describe('R3 with a monster and something to use', () => {
  it('opens the body beside a monster with one press', () => {
    const t = play({ [A]: [0, 1] }, { '1,0': body });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Open');
    expect(t.r3()).toBe(0);
    expect(t.useTile).toHaveBeenCalledOnce();
    t.end();
  });

  describe.each([
    ['on the ladder', { '0,0': climb }, [100, 100]],
    ['on the ladder with an NPC in front', { '0,0': climb, '1,0': { creatureId: NPC } }, [100, 100]],
    ['on the ladder with a closed door in front', { '0,0': climb, '1,0': door }, [100, 100]],
    ['on the ladder with a body in front', { '0,0': climb, '1,0': body }, [100, 100]],
    ['in front of the ladder', { '1,0': climb }, [101, 100]],
    ['in front of the ladder, on a body', { '1,0': climb, '0,0': body }, [101, 100]],
  ] as const)('%s, with monsters around', (_, tiles, [x, y]) => {
    const start = () => {
      const t = play({ [A]: [-1, 0], [B]: [0, 1], [C]: [-1, 1] }, tiles as Record<string, Partial<TileActions>>);
      t.wait(400);
      return t;
    };
    const climbed = (t: ReturnType<typeof play>, times: number) => {
      expect(t.useTile).toHaveBeenCalledTimes(times);
      if (times) expect(t.useTile).toHaveBeenLastCalledWith(expect.objectContaining({ x, y }), expect.anything());
    };

    it('one press leaves, without an attack', () => {
      const t = start();
      expect(t.prompt(true)).toBe('R3 · Climb\nHold: more');
      expect(t.r3()).toBe(0);
      climbed(t, 1);
      t.end();
    });

    it('fights with Attack and leaves with one press of R3 in the middle of it', () => {
      const t = start(), attack = () => { t.combat.attackNextMonster(); t.prompt(); return t.combat.targetId; };
      expect(new Set([attack(), attack(), attack()])).toEqual(new Set([A, B, C]));
      climbed(t, 0);
      const target = t.combat.targetId;
      expect(t.prompt()).toBe('R3 · Climb');
      expect(t.r3()).toBe(target); // The attack is not what the press ends.
      climbed(t, 1);
      t.end();
    });

    it('leaves also in a fight, and when monsters move or die during the press', () => {
      const t = start();
      t.combat.attackNextMonster();
      t.prompt();
      t.controls.press();
      t.move(C, 0, -1); t.kill(A); t.wait(600);
      t.prompt();
      t.controls.use();
      climbed(t, 1);
      t.end();
    });

    it('a quick second press does not lead straight back, a later one does', () => {
      const t = start();
      t.r3(); t.r3();
      climbed(t, 1);
      t.wait(600);
      t.r3();
      climbed(t, 2);
      t.end();
    });

    it('offers it first when R3 is held', () => {
      const t = start();
      t.controls.options();
      expect(document.activeElement!.textContent).toContain('Climb');
      t.end();
    });
  });

  it.each([
    ['a rat on the ladder and another behind', { [A]: [0, 1], [B]: [-1, 0] }, climb, 'Climb'],
    ['a dog three tiles away', { [A]: [3, 0] }, { ...door, useVerb:'Close' }, 'Close'],
    ['a monster in the doorway', { [A]: [0, 1] }, door, 'Open'],
    ['a monster on the body', { [A]: [0, 1] }, body, 'Open'],
  ] as const)('uses the tile beside the player with %s', (_, places, tile, verb) => {
    const t = play(places, { '0,1': tile });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · ' + verb);
    expect(t.r3()).toBe(0);
    expect(t.useTile).toHaveBeenCalledWith({x:100,y:101,z:7}, expect.any(Function));
    expect(document.querySelector('.action-sheet')).toBeNull();
    t.wait(600);
    const target = t.attack();
    expect(target).toBeTruthy();
    expect(t.r3()).toBe(target);
    expect(t.useTile).toHaveBeenCalledTimes(2);
    t.end();
  });

  it('does nothing with a monster alone even far away', () => {
    const t = play({ [A]: [6, 0] });
    t.wait(400);
    expect(t.prompt()).toBe('');
    expect(t.controls.use()).toBe('Nothing to do here');
    expect(t.combat.targetId).toBe(0);
    t.end();
  });

  it('asks to come closer to an NPC instead of naming a monster far away', () => {
    const t = play({ [A]: [6, 0], [NPC]: [0, 3] });
    t.wait(400); t.prompt(); t.wait(500);
    expect(t.prompt()).toBe('Move closer to talk to Sam');
    t.move(NPC, 0, 2);
    t.wait(500); t.prompt(); t.wait(500);
    expect(t.prompt()).toBe('R3 · Talk: Sam');
    t.end();
  });
});
