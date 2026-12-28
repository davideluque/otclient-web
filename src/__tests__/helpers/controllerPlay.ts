import { vi } from 'vitest';
import { CanvasTextMetrics, Container, type Text } from 'pixi.js';
import { ContainerManager } from '../../lib/containers';
import { GameWorld } from '../../lib/GameWorld';
import type { WorldCreature } from '../../lib/GameWorld';
import { resetButtonNames } from '../../lib/gamepad/buttonNames';
import { mountController } from '../../lib/gamepad/runtime';
import { bindBattleList } from '../../lib/jamera/battleBinding';
import { bindCombat } from '../../lib/jamera/combatBinding';
import type { InteractionsHandle, OpenableThing, TileActions } from '../../lib/jamera/interactions';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';
import type { GameClient } from '../../lib/net/common/GameClient';
import type { WirePosition } from '../../lib/net/common/types';

/** The real controller and the real fight on a stand-in for the map: from the pressed button to what is sent. */
export const L1 = 4, L2 = 6, R2 = 7, L3 = 10, R3 = 11, SELF = 0x10000001, RAT = 0x40000001, WOLF = 0x40000002, NPC = 0x80000001, ANNA = 0x10000002;
let controller: ReturnType<typeof mountController> | undefined;
let combat: ReturnType<typeof bindCombat> | undefined;
let battle: ReturnType<typeof bindBattleList> | undefined;
export const startClock = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] });
export function endPlay(): void {
  controller?.destroy(); controller = undefined; combat?.destroy(); combat = undefined; battle?.destroy(); battle = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
}

export const ladder = (stackPos = 1): Partial<TileActions> => ({ use: 'use', useVerb: 'Climb', useTarget: { thingId: 9, stackPos } });
export const door: Partial<TileActions> = { use: 'use', useVerb: 'Open', useTarget: { thingId: 8, stackPos: 1 } };
/** You at 100,100 looking east, a rat behind you and a wolf two tiles south. */
export function play(start: Record<string, Partial<TileActions>>) {
  // No canvas here to measure text with.
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(text => ({ width: text.length * 6, height: 13 }) as CanvasTextMetrics);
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
  const interactions = { cancelArmed() {}, tooLate() {},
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
  const root = new Container(), plates = new Map([SELF, RAT, WOLF].map(id => [id, new Container()]));
  control.bindWorld(root, world, interactions, protocol.creature.isMonsterId, combat, () => {}, undefined, undefined, protocol.creature.isPlayerId,
    undefined, undefined, id => plates.get(id) ?? null);
  const fight = combat, list = battle = bindBattleList(world, () => fight);
  list.setVisible(false);
  control.bindBattle(list, () => {});
  const wait = (ms: number) => { for (let left = ms; left > 0; left -= 16) { vi.advanceTimersByTime(Math.min(16, left)); frame(performance.now()); } };
  const hold = (index: number, down: boolean) => { pad.buttons[index] = { pressed: down, value: Number(down) }; wait(16); };
  const tap = (index: number, ms = 80) => { hold(index, true); wait(ms); hold(index, false); };
  const change = (next: Record<string, Partial<TileActions>>) => { Object.assign(tiles, next); (world as { tileRevision: number }).tileRevision++; };
  const line = () => document.querySelector('.controller-r3')!.textContent;
  /** The picture of a button in the world: its name, and the creature or the tile it is at. */
  const pictures = () => {
    const drawn = (parent: Container) => parent.children.find(child => child.label === 'Controller button' && child.alpha > 0);
    return [...[...plates].map(([id, plate]) => [id, drawn(plate)] as const), ['', drawn(root)] as const]
      .flatMap(([at, shown]) => shown ? [(shown.children[1] as Text).text + ' at ' + (at || Math.floor(shown.x / 32) + ',' + Math.floor((shown.y + 9) / 32))] : []);
  };
  const picture = () => pictures()[0] ?? null;
  hold(4, true); hold(4, false); wait(700);
  return { pad, root, plates, picture, pictures, world, creatures, combat, interactions, climbed, tiles, bodies, wait, hold, tap, change, line, goTo(x: number, y: number, z = 7) { Object.assign(world, { playerX: x, playerY: y, playerZ: z }); } };
}
