// @vitest-environment happy-dom
// #1025: at a ladder R3 leaves and L3 fights, from the pressed stick to what is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { ContainerManager } from '../lib/containers';
import { GameWorld } from '../lib/GameWorld';
import type { WorldCreature } from '../lib/GameWorld';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { saveLootButton } from '../lib/gamepad/bindings';
import { mountController } from '../lib/gamepad/runtime';
import { bindCombat } from '../lib/jamera/combatBinding';
import type { InteractionsHandle, OpenableThing, TileActions } from '../lib/jamera/interactions';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { WirePosition } from '../lib/net/common/types';

const L3 = 10, R3 = 11, SELF = 0x10000001, RAT = 0x40000001, WOLF = 0x40000002, NPC = 0x80000001;
let controller: ReturnType<typeof mountController> | undefined;
let combat: ReturnType<typeof bindCombat> | undefined;
beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] }));
afterEach(() => {
  controller?.destroy(); controller = undefined; combat?.destroy(); combat = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const ladder = (stackPos = 1): Partial<TileActions> => ({ use: 'use', useVerb: 'Climb', useTarget: { thingId: 9, stackPos } });
const door: Partial<TileActions> = { use: 'use', useVerb: 'Open', useTarget: { thingId: 8, stackPos: 1 } };
/** You at 100,100 looking east, a rat behind you and a wolf two tiles south. */
function play(start: Record<string, Partial<TileActions>>) {
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const creatures = [{ id: RAT, name: 'Rat', x: 99, y: 100, z: 7, health: 100 }, { id: WOLF, name: 'Wolf', x: 100, y: 102, z: 7, health: 100 }] as WorldCreature[];
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const world = Object.assign(new GameWorld(protocol), { playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => creatures, canSee: () => true, mayLootAt: () => true,
    getCreature: (id: number) => id === SELF ? { id, name: 'Me', direction: 1 } : creatures.find(c => c.id === id) }) as unknown as GameWorld;
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game', send: () => true } as unknown as GameClient;
  combat = bindCombat(client, world, true);
  const tiles = { ...start }, climbed: string[] = [], bodies: Record<string, OpenableThing[]> = {};
  const key = (p: WirePosition) => p.x + ',' + p.y;
  const interactions = {
    describeTile: (p: WirePosition) => ({ inReach: true, use: null, canLook: true,
      creatureId: creatures.find(c => key(c) === key(p) && c.z === p.z)?.id ?? null, ...tiles[key(p)] }),
    useTile: (p: WirePosition) => { climbed.push(key(p) + ',' + p.z); return true; },
    containersOn: (p: WirePosition) => [...bodies[key(p)] ?? []], openThing: vi.fn(() => true),
  } as unknown as InteractionsHandle;
  const control = controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  control.enter(combat);
  control.bindInventory({ client, containers: new ContainerManager(), equipment: new Map(), subscribeEquipment: () => () => {},
    player: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }), floorItem: () => null, renderThumb: () => null, capacity: () => null,
    isContainer: () => true, isStackable: () => false, wornIn: () => null, nameOf: () => null, useVerb: () => null, needsTarget: () => false,
    useOnSelf: vi.fn(), armUseWith: vi.fn() }, { isBody: () => true, leaveOut: () => {} });
  control.bindWorld(new Container(), world, interactions, protocol.creature.isMonsterId, combat, () => {}, undefined, undefined, protocol.creature.isPlayerId);
  const wait = (ms: number) => { for (let left = ms; left > 0; left -= 16) { vi.advanceTimersByTime(Math.min(16, left)); frame(performance.now()); } };
  const hold = (index: number, down: boolean) => { pad.buttons[index] = { pressed: down, value: Number(down) }; wait(16); };
  const tap = (index: number, ms = 80) => { hold(index, true); wait(ms); hold(index, false); };
  const change = (next: Record<string, Partial<TileActions>>) => { Object.assign(tiles, next); (world as { tileRevision: number }).tileRevision++; };
  const line = () => document.querySelector('.controller-r3')!.textContent;
  hold(4, true); hold(4, false); wait(700);
  return { world, creatures, combat, climbed, tiles, bodies, wait, hold, tap, change, line, goTo(x: number, y: number, z = 7) { Object.assign(world, { playerX: x, playerY: y, playerZ: z }); } };
}

describe('at a ladder with monsters around', () => {
  it('says Climb and leaves with one press', () => {
    const t = play({ '100,100': ladder() });
    expect(t.line()).toContain('Climb');
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
    expect(t.combat.targetId).toBe(0);
  });

  it('fights with L3 and leaves with R3 in the middle of it', () => {
    const t = play({ '100,100': ladder() });
    t.tap(L3); expect(t.combat.targetId).toBe(RAT);
    t.tap(L3); expect(t.combat.targetId).toBe(WOLF);
    expect(t.climbed).toEqual([]);
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });

  it('leaves with a slow press too, up to the moment the menu opens', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R3, 400);
    expect(t.climbed).toHaveLength(1);
  });

  it('a slow press anywhere else is still a hold called off', () => {
    const t = play({});
    t.tap(R3, 400);
    expect(t.combat.targetId).toBe(0);
  });

  it('leaves when the button went down one step before the ladder', () => {
    const t = play({ '101,100': { creatureId: NPC }, '102,100': ladder() });
    expect(t.line()).toContain('Attack');
    t.hold(R3, true);
    t.goTo(102, 100);
    t.hold(R3, false);
    expect(t.climbed).toEqual(['102,100,7']);
    expect(t.combat.targetId).toBe(0);
  });

  it('leaves when the line on the screen is still the one from the step before', () => {
    const t = play({ '103,100': ladder() });
    expect(t.line()).toContain('Attack');
    t.goTo(103, 100);
    t.tap(R3);
    expect(t.climbed).toEqual(['103,100,7']);
  });

  it('leaves when blood drips on the ladder during the press', () => {
    const t = play({ '100,100': ladder() });
    t.hold(R3, true);
    t.change({ '100,100': ladder(2) });
    t.hold(R3, false);
    expect(t.climbed).toHaveLength(1);
  });

  it('leaves while the tile in front has not arrived yet', () => {
    const t = play({ '100,100': ladder(), '101,100': { loaded: false } });
    t.tap(R3);
    expect(t.climbed).toHaveLength(1);
  });

  it('takes the ladder in front when there is one underfoot as well', () => {
    const t = play({ '100,100': ladder(), '101,100': ladder() });
    t.tap(R3);
    expect(t.climbed).toEqual(['101,100,7']);
  });

  it('leaves the ladder underfoot when a monster stands on the one in front', () => {
    const t = play({ '100,100': ladder(), '101,100': ladder() });
    t.creatures[0].x = 101; t.world.creatureRevision++;
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });

  it('does not come straight back with a nervous second press, but does after that', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R3); t.goTo(100, 100, 6); t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
    t.wait(600); t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7', '100,100,6']);
  });

  it('leaves also for who loots with R3, and loots beside the ladder', () => {
    saveLootButton('r3');
    const t = play({ '101,100': door });
    t.creatures.length = 0; t.world.creatureRevision++;
    const position = { x: 100, y: 99, z: 7 };
    t.bodies['100,99'] = [{ position, thingId: 106, stackPos: 1, item: { id: 106 } } as OpenableThing];
    t.world.onCreatureDied!({ id: RAT, ...position, health: 0 } as WorldCreature);
    t.wait(1000);
    expect(t.line()).toContain('Loot');
    t.change({ '100,100': ladder() });
    t.wait(50);
    expect(t.line()).toContain('Climb');
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });
});
