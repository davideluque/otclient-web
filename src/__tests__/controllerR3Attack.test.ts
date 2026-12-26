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

// Text is measured on a canvas, which these tests do not have.
vi.mock('../lib/render/worldText', async () => {
  const { Container } = await import('pixi.js');
  return { createWorldText: () => Object.assign(new Container(), { text: '', anchor: { set() {} } }) };
});

/** The real choice of targets and the real R3 rule, on a stand-in for the map (#946). */
const A = 0x40000001, B = 0x40000002, C = 0x40000003, D = 0x40000004, NPC = 0x80000001, SELF = 0x10000001;
beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] }));
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

const names: Record<number, string> = { [A]: 'Rat', [B]: 'Wolf', [C]: 'Cyclops', [D]: 'Dragon', [NPC]: 'Sam' };
function play(places: Record<number, [x: number, y: number]>, tiles: Record<string, Partial<TileActions>> = {}) {
  const creatures = Object.entries(places).map(([id, [x, y]]) => ({ id: Number(id), name: names[Number(id)], x: 100 + x, y: 100 + y, z: 7, health: 100 }));
  const world = Object.assign(new GameWorld(new GameProtocol()), {
    playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7, getAllCreatures: () => creatures,
    getCreature: (id: number) => id === SELF ? { id, direction: 1 } : creatures.find(c => c.id === id),
  }) as unknown as GameWorld;
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game', send: () => true } as unknown as GameClient;
  const combat = bindCombat(client, world, true);
  const useTile = vi.fn(() => true);
  const describeTile = (p: { x: number; y: number }) => ({ inReach: true, use: null, canPickUp: false, canUseWith: false, canLook: true,
    creatureId: creatures.find(c => c.x === p.x && c.y === p.y && c.health > 0)?.id ?? null, ...tiles[(p.x - 100) + ',' + (p.y - 100)] }) as TileActions;
  const interactions = { describeTile, useTile, containersOn: () => [] } as unknown as InteractionsHandle;
  const root = new Container(), plates = new Map(creatures.map(({ id }) => [id, new Container()]));
  const controls = bindControllerWorld(root, world, interactions, protocol.creature.isMonsterId, combat,
    undefined, undefined, undefined, protocol.creature.isPlayerId, undefined, id => id === 9, id => plates.get(id) ?? null);
  const prompt = (holds = false) => controls.update(true, binding => binding === 'action:interact' ? 'R3' : holds ? 'Hold R3' : '', false, performance.now());
  const move = (id: number, x: number, y: number) => { Object.assign(creatures.find(c => c.id === id)!, { x: 100 + x, y: 100 + y }); world.creatureRevision++; };
  return {
    combat, useTile, prompt, move, creatures, controls, plates,
    /** Where the picture of the button is: at a creature, or on a tile seen from the player. */
    button() {
      const drawn = (parent: Container) => parent.children.find(child => child.label === 'Controller button');
      const at = [...plates].find(([, plate]) => !plate.destroyed && drawn(plate))?.[0], tile = drawn(root);
      return at ? names[at] : tile ? [Math.floor(tile.x / 32) - 100, Math.floor(tile.y / 32) - 100] : null;
    },
    /** The server refuses the attack, or the target died: the same packet. */
    refuse: () => dispatcher.dispatch(new InputPacket(new Uint8Array([protocol.serverOpcodes.CancelTarget]).buffer)),
    kill(id: number) { creatures.find(c => c.id === id)!.health = 0; world.creatureRevision++; },
    r3() { controls.press(); controls.use(); vi.advanceTimersByTime(200); return combat.targetId; },
    wait: (ms: number) => vi.advanceTimersByTime(ms),
    end() { controls.destroy(); combat.destroy(); },
  };
}
const body: Partial<TileActions> = { use: 'open', useVerb: 'Open', useTarget: { thingId: 9, stackPos: 1 } };
const climb: Partial<TileActions> = { use: 'use', useVerb: 'Climb', useTarget: { thingId: 9, stackPos: 1 } };
const door: Partial<TileActions> = { use: 'use', useVerb: 'Open', useTarget: { thingId: 9, stackPos: 1 } };

describe('R3 with monsters around', () => {
  it('attacks the nearest first and names it, wherever the player looks', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Attack: Rat');
    expect(t.r3()).toBe(A);
    expect(t.prompt()).toBe('R3 · Attack: Wolf');
    t.end();
  });

  it('gives each of three moving monsters its turn before one comes back', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0] });
    expect(t.r3()).toBe(A);
    t.move(A, -2, 0); t.move(B, 0, 1);
    expect(t.r3()).toBe(B);
    t.move(A, -1, 0); t.move(B, 0, 2); // The rat is nearest again: by distance alone it would be its turn.
    expect(t.r3()).toBe(C);
    expect([t.r3(), t.r3(), t.r3()]).toEqual([A, B, C]);
    t.end();
  });

  it('takes the one in front first when it is as due as the others', () => {
    const t = play({ [A]: [-1, 0], [B]: [1, 0], [C]: [0, 1] });
    expect(t.r3()).toBe(B);
    expect(t.r3()).toBe(A);
    expect(t.r3()).toBe(C);
    t.end();
  });

  it('starts with the nearest again after a while, and after a kill', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0] });
    t.r3(); t.r3();
    t.wait(4000);
    expect(t.r3()).toBe(A);
    t.creatures.find(c => c.id === A)!.health = 0;
    t.wait(1000);
    expect(t.combat.targetId).toBe(0);
    expect(t.r3()).toBe(B);
    t.end();
  });

  it('attacks the monster the button named, also when another came nearer during the press', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.wait(400);
    t.prompt();
    t.controls.press();
    t.move(A, -3, 0); t.move(B, 0, 1);
    t.controls.use();
    expect(t.combat.targetId).toBe(A);
    t.end();
  });

  it('says so as long as the button is down, and attacks nothing when that monster dies', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.wait(400);
    t.prompt();
    t.controls.press();
    t.move(A, -3, 0); t.move(B, 0, 1);
    expect(t.prompt()).toBe('R3 · Attack: Rat');
    t.kill(A);
    expect(t.prompt()).toBe('R3 · Attack: Wolf');
    t.controls.use();
    expect(t.combat.targetId).toBe(0);
    expect(t.r3()).toBe(B);
    t.end();
  });

  it('forgets a press that something else took', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.controls.press();
    t.controls.release();
    t.move(A, -3, 0); t.move(B, 0, 1);
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Attack: Wolf');
    t.controls.use();
    expect(t.combat.targetId).toBe(B);
    t.end();
  });

  it('goes on to the next when the server refuses the nearest', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    expect(t.r3()).toBe(A);
    t.refuse();
    expect(t.combat.targetId).toBe(0);
    expect(t.r3()).toBe(B);
    t.end();
    const alone = play({ [A]: [-1, 0] });
    alone.r3(); alone.refuse(); alone.wait(600);
    expect(alone.r3()).toBe(A); // Nothing else to attack: it can be tried again.
    alone.end();
  });

  it('starts with the nearest after a kill, also when auto-attack chose the next target itself', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2], [C]: [3, 0], [D]: [0, 6] });
    t.combat.setAttacking(true);
    t.r3(); t.r3();
    expect(t.combat.targetId).toBe(C);
    t.kill(C);
    t.wait(600);
    expect(t.combat.targetId).toBe(A);
    expect(t.r3()).toBe(B); // Not the one far away, which had no turn yet.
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
    expect([t.r3(), t.r3(), t.r3()]).toEqual([A, A, A]);
    t.wait(1000);
    expect(t.r3()).toBe(A);
    t.end();
  });
});

describe('R3 with a monster and something to use', () => {
  it('attacks the monster beside a body first, then opens the body', () => {
    const t = play({ [A]: [0, 1] }, { '1,0': body });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Attack: Rat');
    expect(t.r3()).toBe(A);
    expect(t.useTile).not.toHaveBeenCalled();
    expect(t.prompt()).toBe('R3 · Open');
    t.r3();
    expect(t.useTile).toHaveBeenCalledTimes(1);
    expect(t.combat.targetId).toBe(A);
    t.end();
  });

  // The owner's rule: with a monster near, R3 attacks. Holding it is the way out, first in the menu.
  it.each([
    ['a ladder underfoot', { '0,0': climb }, 'Climb', [100, 100]],
    ['a ladder underfoot and an NPC in front', { '0,0': climb, '1,0': { creatureId: NPC } }, 'Climb', [100, 100]],
    ['a closed door in front', { '1,0': door }, 'Open', [101, 100]],
  ] as const)('attacks beside %s, and holding offers that first', (_, tiles, verb, [x, y]) => {
    const t = play({ [A]: [-1, 0], [B]: [0, 1] }, tiles as Record<string, Partial<TileActions>>);
    t.wait(400);
    expect(t.prompt(true)).toBe('R3 · Attack: Rat\nHold: ' + verb);
    const press = () => { t.prompt(); return t.r3(); }; // The line is drawn anew in every frame.
    expect([press(), press(), press()]).toEqual([A, B, A]);
    expect(t.useTile).not.toHaveBeenCalled();
    t.controls.options();
    const first = document.activeElement as HTMLElement;
    expect(first.textContent).toContain(verb);
    first.click();
    expect(t.useTile).toHaveBeenCalledWith(expect.objectContaining({ x, y }), expect.anything());
    expect(t.combat.targetId).toBe(A);
    t.end();
  });

  it.each([
    ['ladder underfoot', { '0,0': climb }, 'Climb'],
    ['closed door in front', { '1,0': door }, 'Open'],
  ] as const)('never takes a second quick press as the way out: %s', (_, tiles, verb) => {
    const t = play({ [A]: [-1, 0], [B]: [0, 6] }, tiles as Record<string, Partial<TileActions>>);
    t.wait(400);
    t.prompt();
    expect([t.r3(), t.r3()]).toEqual([A, A]);
    t.wait(1000);
    expect(t.prompt(true)).toBe('R3 · Attack: Rat\nHold: ' + verb);
    expect(t.controls.offersAttack()).toBe(false); // Nothing new to attack: no tip about it.
    expect(t.r3()).toBe(A); // Also later, and it does not stop the attack.
    expect(t.useTile).not.toHaveBeenCalled();
    t.kill(A);
    t.wait(1000);
    expect(t.prompt()).toBe('R3 · ' + verb);
    t.r3();
    expect(t.useTile).toHaveBeenCalledTimes(1);
    t.end();
  });

  it('still opens a body beside you with a press when the only monster near is the target', () => {
    const t = play({ [A]: [-1, 0] }, { '1,0': body });
    t.r3();
    t.wait(1000);
    expect(t.prompt()).toBe('R3 · Open');
    t.end();
  });

  it('goes on among the monsters near you while there is something to use, and to all of them otherwise', () => {
    const places: Record<number, [number, number]> = { [A]: [-1, 0], [B]: [0, 2], [C]: [0, 6] };
    const beside = play(places, { '1,0': body });
    expect([beside.r3(), beside.r3(), beside.r3()]).toEqual([A, B, A]);
    expect(beside.useTile).not.toHaveBeenCalled();
    beside.end();
    const open = play(places);
    expect([open.r3(), open.r3(), open.r3()]).toEqual([A, B, C]);
    open.end();
  });

  it('opens a body where a monster died, before the server takes it from the tile', () => {
    const t = play({ [A]: [1, 0] }, { '1,0': { ...body, creatureId: A } });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Attack: Rat');
    t.kill(A);
    expect(t.prompt()).toBe('R3 · Open');
    expect(t.controls.offersAttack()).toBe(false);
    t.end();
  });

  it('uses what is in front while a monster is only far away, and attacks that when there is nothing', () => {
    const t = play({ [A]: [6, 0] }, { '1,0': body });
    t.wait(400);
    expect(t.prompt()).toBe('R3 · Open');
    t.end();
    const open = play({ [A]: [6, 0] });
    open.wait(400);
    expect(open.prompt()).toBe('R3 · Attack: Rat');
    expect(open.r3()).toBe(A);
    open.end();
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

describe('the button on the map', () => {
  it('is at the monster that the next press attacks, and gone when that would change nothing', () => {
    const t = play({ [A]: [-1, 0], [B]: [0, 2] });
    t.prompt();
    expect(t.button()).toBe(null); // Like the line at the bottom: not while you walk.
    t.wait(400); t.prompt();
    expect(t.button()).toBe('Rat');
    t.r3(); t.prompt();
    expect(t.button()).toBe('Wolf');
    t.kill(B); t.prompt();
    expect(t.button()).toBe(null);
    t.end();
  });

  it('comes back after the map took the monster and its name away', () => {
    const t = play({ [A]: [-1, 0] });
    t.wait(400); t.prompt();
    t.plates.get(A)!.destroy({ children: true });
    t.plates.set(A, new Container());
    t.prompt();
    expect(t.button()).toBe('Rat');
    t.controls.update(true, () => 'R3', false, performance.now(), false); // With a mouse, or while R3 loots.
    expect(t.button()).toBe(null);
    t.prompt();
    expect(t.button()).toBe('Rat');
    t.controls.update(false, () => 'R3', false, performance.now());
    expect(t.button()).toBe(null);
    t.end();
  });

  it('is at a body that a press opens, but not at a chest', () => {
    const t = play({}, { '1,0': body });
    t.wait(400); t.prompt();
    expect(t.button()).toEqual([1, 0]);
    t.end();
    const chest = play({}, { '1,0': { ...body, useTarget: { thingId: 8, stackPos: 1 } } });
    chest.wait(400); chest.prompt();
    expect(chest.button()).toBe(null);
    chest.end();
  });
});
