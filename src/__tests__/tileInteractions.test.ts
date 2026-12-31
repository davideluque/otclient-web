// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { bindInteractions, type InteractionsHandle } from '../lib/jamera/interactions';
import { DatAttr, type ThingType } from '../lib/dat';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import type { GameClient } from '../lib/net/common/GameClient';
import type { MapCreature, MapTile } from '../lib/net/common/types';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../lib/net/common/virtualPosition';

const pos = {x:51, y:50, z:7};
const empty = {x:50, y:51, z:7};
const far = {x:56, y:50, z:7};
const creature = {id:4001} as MapCreature;
const from = {position:inventorySlotPosition(5), thingId:2270, stackPos:5};
function setup(itemId: number, attr: number, fixed = false, protocol: GameProtocol | Protocol86 = new GameProtocol()) {
  const item = {id:itemId, count:4};
  const tile: MapTile = {...pos, items:[item], creatures:[creature], things:[
    {kind:'item', item}, {kind:'creature', creature},
  ]};
  const world = new GameWorld(protocol);
  world.playerX = 50;
  world.playerY = 50;
  world.playerZ = 7;
  world.playerCreatureId = 1;
  vi.spyOn(world, 'getTile').mockImplementation((x,y,z) =>
    y === pos.y && z === pos.z && (x === pos.x || x === far.x) ? tile : undefined);
  vi.spyOn(world, 'getCreature').mockImplementation(id =>
    id === creature.id ? {...creature, ...pos} as WorldCreature : undefined);
  // Something fixed lies below a creature, something loose above it.
  const datIndex = new Map([[itemId,{attrs:new Map([[attr,true],[DatAttr.Pickupable,true],...(fixed ? [[DatAttr.OnBottom,true]] as [DatAttr,true][] : [])])} as ThingType]]);
  world.setDatIndex(datIndex);
  const sent: number[][] = [];
  const client = {getProtocol:()=>protocol, send:(p:OutputPacket)=>sent.push([...p.toUint8Array()])} as unknown as GameClient;
  const canvas = document.createElement('canvas');
  const nextContainerId = vi.fn(()=>3);
  const onUseWith = vi.fn();
  const api = bindInteractions(client, world, {canvas} as Application,
    datIndex, { onUseWith,
      useableIds: new Set(), moveableIds:new Set([itemId]), nextContainerId,
    });
  return {onUseWith, api,sent,protocol,nextContainerId,tile,world};
}
const pickUp = (api: InteractionsHandle, at: typeof pos): boolean => {
  const item = api.floorItem(at);
  return !!item && api.moveFloorItem(item, inventorySlotPosition(PLAYER_BACKPACK_SLOT));
};
describe('tile interaction entry points', () => {
  it('lets the server walk to a field but never borrows a target from a pending use', () => {
    const old = setup(1987, DatAttr.Container);
    expect(old.api.browseField).toBeUndefined();
    old.api.destroy();
    const protocol = new Protocol86();
    const { api, sent, nextContainerId } = setup(1987, DatAttr.Container, false, protocol);
    expect(api.floorItem(far)).toBeNull();
    expect(api.floorItem(far, true)?.thingId).toBe(1987);
    expect(api.browseField!(far)).toBe(true);
    expect(api.browseField!(empty)).toBe(false);
    api.armUseWith(from);
    expect(api.browseField!(pos)).toBe(false);
    expect(api.useWithArmed).toBe(true);
    expect(sent).toEqual([[0xcb, 56, 0, 50, 0, 7]]);
    expect(nextContainerId).not.toHaveBeenCalled();
    expect([...protocol.browseField({ x: 0x1234, y: 0xabcd, z: 8 }).toUint8Array()]).toEqual([0xcb, 52, 18, 205, 171, 8]);
    api.destroy();
  });

  it.each([[1948, DatAttr.ForceUse, 'use'], [1987, DatAttr.Container, 'open']] as const)('describes and uses %i without walking', (id,attr,verb) => {
    const {api,sent,protocol,nextContainerId} = setup(id,attr);
    expect(api.describeTile(pos)).toMatchObject({use:verb, inReach:true, creatureId:creature.id, canPickUp:true});
    expect(api.describeTile(far)).toMatchObject({inReach:false, canPickUp:false});
    expect(api.useTile(far)).toBe(false);
    expect(pickUp(api, far)).toBe(false);
    expect(api.useTile(pos)).toBe(true);
    expect(sent).toEqual([[...protocol.actions.buildUseItem(pos,id,0,verb === 'open' ? 3 : 0).toUint8Array()]]);
    expect(nextContainerId).toHaveBeenCalledTimes(verb === 'open' ? 1 : 0);
    expect(pickUp(api, pos)).toBe(true);
    expect(sent[1]).toEqual([...protocol.actions.buildMoveThing(pos,id,0,inventorySlotPosition(PLAYER_BACKPACK_SLOT),4).toUint8Array()]);
    api.destroy();
  });

  it('rotates only a top item the dat marks Rotatable, sending 0x85 with its stack position', () => {
    const rot = setup(1650, DatAttr.Rotatable);
    expect(rot.api.describeTile(pos).canRotate).toBe(true);
    expect(rot.api.rotateTile(pos)).toBe(true);
    expect(rot.sent).toEqual([[...rot.protocol.actions.buildRotateItem(pos,1650,0).toUint8Array()]]);
    rot.api.destroy();
    const plain = setup(1948, DatAttr.ForceUse);
    expect(plain.api.describeTile(pos).canRotate).toBe(false);
    expect(plain.api.rotateTile(pos)).toBe(false);
    expect(plain.sent).toHaveLength(0);
    plain.api.destroy();
  });

  it('looks at the top thing and resolves a specific creature on its current stack', () => {
    const {onUseWith,api,sent,protocol} = setup(1948,DatAttr.ForceUse,true);
    expect(api.lookAtTile(pos)).toBe(true);
    expect(sent[0]).toEqual([...protocol.actions.buildLookAt(pos,creature.id,1).toUint8Array()]);
    for (const target of ['tile','creature']) {
      api.armUseWith(from);
      const fired = target === 'tile' ? api.useWithTile(pos) : api.useWithCreature(creature.id);
      expect(fired).toBe(true);
      expect(sent.at(-1)).toEqual([...protocol.actions.buildUseItemWith(from.position,from.thingId,from.stackPos,pos,creature.id,1).toUint8Array()]);
      expect(api.useWithTile(pos)).toBe(false);
    }
    expect(onUseWith).toHaveBeenCalledTimes(2); // For the moves in the bags, which wait a moment then.
    api.armUseWith(from);
    expect(api.useWithCreature(999)).toBe(false);
    expect(api.useWithTile(pos)).toBe(false);
    api.destroy();
  });

  it('applies an armed use-with to a Battle list monster with 0x84, players via the tile path', () => {
    const {api,sent,protocol} = setup(2000, DatAttr.Stackable);
    const isMonster = vi.spyOn(protocol.creature,'isMonsterId').mockReturnValue(true);
    expect(api.useWithArmed).toBe(false);
    api.armUseWith(from);
    expect(api.useWithArmed).toBe(true);
    expect(api.useWithBattleTarget(creature.id)).toBe(true);
    expect(api.useWithArmed).toBe(false);
    expect(sent.at(-1)).toEqual([...protocol.actions.buildUseItemOnCreature(from.position,from.thingId,from.stackPos,creature.id).toUint8Array()]);
    expect(sent.at(-1)![0]).toBe(0x84);
    api.armUseWith(from);
    expect(api.useWithBattleTarget(999)).toBe(false);
    expect(api.useWithArmed).toBe(false);
    expect(sent).toHaveLength(1);
    // Anything the protocol does not call a monster uses the tile path, never 0x84.
    isMonster.mockReturnValue(false);
    api.armUseWith(from);
    api.useWithBattleTarget(creature.id);
    expect(sent.every(packet => packet[0] !== 0x84 || packet === sent[0])).toBe(true);
    api.destroy();
  });

  it.each(['pushed', 'covered'])('does not pick up another identical bag after being %s', change => {
    const {api, tile, sent, world} = setup(1987, DatAttr.Container);
    const bag = api.floorItem(pos)!;
    if (change === 'pushed') world.playerX -= 2;
    else {
      const replacement = { ...bag.item };
      tile.items.unshift(replacement);
      tile.things.unshift({ kind: 'item', item: replacement });
    }
    expect(api.moveFloorItem(bag, inventorySlotPosition(PLAYER_BACKPACK_SLOT))).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });

  it('will not pick up through the top down item or reach past an immovable one', () => {
    const {api,sent,tile} = setup(2000, DatAttr.Stackable);
    const block = {id:2001};
    tile.items.unshift(block);
    tile.things.unshift({kind:'item',item:block});
    expect(api.describeTile(pos).canPickUp).toBe(false);
    expect(pickUp(api, pos)).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });

  it('targets the named creature at its actual stack even when a thing covers it', () => {
    const {api,sent,tile,protocol} = setup(2000, DatAttr.Stackable);
    tile.things.reverse();
    api.armUseWith(from);
    expect(api.useWithCreature(creature.id)).toBe(true);
    expect(sent[0]).toEqual([...protocol.actions.buildUseItemWith(from.position,from.thingId,from.stackPos,pos,creature.id,0).toUint8Array()]);
    api.destroy();
  });

  it('sends nothing for empty tiles and consumes a use-with miss', () => {
    const {api,sent} = setup(1948,DatAttr.ForceUse);
    expect(api.describeTile(empty)).toMatchObject({use:null,creatureId:null,canPickUp:false});
    expect(api.lookAtTile(empty)).toBe(false);
    expect(api.useTile(empty)).toBe(false);
    expect(pickUp(api, empty)).toBe(false);
    api.armUseWith(from);
    expect(api.useWithTile(empty)).toBe(false);
    expect(api.useWithTile(pos)).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });
});

it('does not open a buried container when the server would use its covering item', () => {
  const {api,tile,sent,nextContainerId} = setup(2000,DatAttr.Container);
  const covering = {id:2001};
  tile.things.splice(0,tile.things.length,{kind:'creature',creature},{kind:'item',item:covering},{kind:'item',item:tile.items[0]});
  tile.items.unshift(covering);
  expect(api.describeTile(pos).use).toBeNull();
  expect(api.useTile(pos)).toBe(false);
  expect(sent).toEqual([]);
  expect(nextContainerId).not.toHaveBeenCalled();
  api.destroy();
});

it('arms only the reachable multi-use source and checks it again before sending', () => {
  const {api,tile,sent} = setup(2270,DatAttr.MultiUse);
  try {
    expect(api.describeTile(pos).canUseWith).toBe(true);
    expect(api.armTileUseWith(far)).toBe(false);
    expect(api.armTileUseWith(pos)).toBe(true);
    tile.things.shift();
    expect(api.useWithTile(pos)).toBe(false);
    expect(sent).toEqual([]);
  } finally { api.destroy(); }
});

describe('a body on a ladder', () => {
  const LADDER = 1948, RAT = 2813, BLOOD = 2019;
  function shared(protocol: GameProtocol | Protocol86) {
    const world = new GameWorld(protocol);
    Object.assign(world, {playerX:51, playerY:50, playerZ:7});
    const things = [100, BLOOD, LADDER, RAT].map(id => ({kind:'item' as const, item:{id}}));
    vi.spyOn(world, 'getTile').mockReturnValue({...pos, things, items:things.map(t => t.item), creatures:[]});
    const datIndex = new Map([[100, [[DatAttr.Ground, 150]]], [BLOOD, [[DatAttr.OnBottom, true]]], [RAT, [[DatAttr.Container, true]]],
      [LADDER, [[DatAttr.OnBottom, true], [DatAttr.ForceUse, true], [DatAttr.LensHelp, 1100]]]]
      .map(([id, attrs]) => [id, {attrs:new Map(attrs as [DatAttr, true][])} as ThingType] as [number, ThingType]));
    world.setDatIndex(datIndex);
    const sent: number[][] = [];
    const client = {getProtocol:()=>protocol, send:(p:OutputPacket)=>sent.push([...p.toUint8Array()])} as unknown as GameClient;
    const api = bindInteractions(client, world, {canvas:document.createElement('canvas')} as Application, datIndex, {nextContainerId:()=>3});
    return {api, sent};
  }
  it('climbs with Use and still opens the body, each at its own place in the stack', () => {
    const protocol = new Protocol86(), {api, sent} = shared(protocol);
    expect(api.describeTile(pos)).toMatchObject({useVerb:'Climb', use:'use', body:{thingId:RAT, stackPos:3}});
    api.useTile(pos);
    api.openTile(pos, () => {});
    expect(sent).toEqual([protocol.actions.buildUseItem(pos,LADDER,2,0), protocol.actions.buildUseItem(pos,RAT,3,3)].map(p => [...p.toUint8Array()]));
    api.destroy();
  });
  it('offers only the ladder where the server always takes it', () => {
    const {api, sent} = shared(new GameProtocol());
    expect(api.describeTile(pos)).toMatchObject({useVerb:'Climb', body:null});
    expect(api.openTile(pos, () => {})).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });
});

describe.each([['7.6', GameProtocol], ['8.6', Protocol86]])('a rope spot on %s', (_, Protocol) => {
  const DIRT = 386, LADDER = 1948, RAT = 2813, ROPE = 3003, TOOLS = 9594;
  const worn = (id: number) => ({item:{id}, from:{position:inventorySlotPosition(6), thingId:id, stackPos:6}});
  const inBag = (id: number) => ({item:{id}, from:{position:containerSlotPosition(2, 4), thingId:id, stackPos:4}});
  function mount(carried: ReturnType<typeof worn>[], tile = [DIRT], known = true) {
    const protocol = new Protocol(), world = new GameWorld(protocol);
    Object.assign(world, {playerX:50, playerY:50, playerZ:7});
    const things = tile.map(id => ({kind:'item' as const, item:{id}}));
    vi.spyOn(world, 'getTile').mockReturnValue({...pos, things, items:things.map(t => t.item), creatures:[]});
    const datIndex = new Map([[DIRT, [[DatAttr.Ground, 150]]], [RAT, [[DatAttr.Container, true]]],
      [LADDER, [[DatAttr.OnBottom, true], [DatAttr.ForceUse, true], [DatAttr.LensHelp, 1100]]]]
      .map(([id, attrs]) => [id, {attrs:new Map(attrs as [DatAttr, true][])} as ThingType] as [number, ThingType]));
    world.setDatIndex(datIndex);
    const sent: number[][] = [];
    const client = {getProtocol:()=>protocol, send:(p:OutputPacket)=>sent.push([...p.toUint8Array()])} as unknown as GameClient;
    const none = new Set<number>();
    const api = bindInteractions(client, world, {canvas:document.createElement('canvas')} as Application, datIndex, {nextContainerId:()=>3, carried:()=>carried,
      objectRoles: {food:none, scripted:none, closedDoors:none, doors:none, distRead:none, useRead:none,
        ...(known && {ropeSpots:new Set([DIRT]), ropes:new Set([ROPE, TOOLS])})}});
    const roped = ({from}: ReturnType<typeof worn>) => [...protocol.actions.buildUseItemWith(from.position, from.thingId, from.stackPos, pos, DIRT, 0).toUint8Array()];
    return {api, sent, protocol, things, roped};
  }
  const bytes = (p: OutputPacket) => [...p.toUint8Array()];

  it.each([['in the hand', worn(ROPE)], ['in an open bag', inBag(ROPE)]])('climbs with the rope %s', (_where, rope) => {
    const {api, sent, roped} = mount([worn(3264), rope]);
    expect(api.describeTile(pos)).toMatchObject({use:'use', useVerb:'Climb', useTarget:{thingId:DIRT, stackPos:0}, body:null, ropeSpot:true});
    expect(api.useTile(pos)).toBe(true);
    expect(sent).toEqual([roped(rope)]);
    api.destroy();
  });
  it('does and says nothing without a rope', () => {
    const {api, sent} = mount([worn(3264)]);
    expect(api.describeTile(pos)).toMatchObject({use:null, useVerb:null, useTarget:null, body:null, ropeSpot:true});
    expect(api.useTile(pos)).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });
  it('changes nothing with a set of items that knows no ropes', () => {
    const {api, sent} = mount([worn(ROPE)], [DIRT], false);
    expect(api.describeTile(pos)).toMatchObject({use:null, useVerb:null, ropeSpot:false});
    expect(api.useTile(pos)).toBe(false);
    expect(sent).toEqual([]);
    api.destroy();
  });
  it('takes the plain rope before a tool that can jam', () => {
    const {api, sent, roped} = mount([worn(TOOLS), inBag(ROPE)]);
    api.useTile(pos);
    expect(sent).toEqual([roped(inBag(ROPE))]);
    api.destroy();
  });
  it('climbs below a body, which can still be opened', () => {
    const {api, sent, protocol, roped} = mount([worn(ROPE)], [DIRT, RAT]);
    expect(api.describeTile(pos)).toMatchObject({use:'use', useVerb:'Climb', body:{thingId:RAT, stackPos:1}});
    api.useTile(pos);
    expect(api.openTile(pos, () => {})).toBe(true);
    expect(sent).toEqual([roped(worn(ROPE)), bytes(protocol.actions.buildUseItem(pos, RAT, 1, 3))]);
    api.destroy();
  });
  it('opens that body with Use when there is no rope', () => {
    const {api} = mount([], [DIRT, RAT]);
    expect(api.describeTile(pos)).toMatchObject({use:'open', useVerb:'Open', body:null});
    api.destroy();
  });
  it('needs no rope for a ladder', () => {
    const {api, sent, protocol} = mount([worn(ROPE)], [DIRT, LADDER]);
    api.useTile(pos);
    expect(sent).toEqual([bytes(protocol.actions.buildUseItem(pos, LADDER, 1, 0))]);
    api.destroy();
  });
  it('stays with the spot a menu was opened for, and within reach', () => {
    const {api, sent, things} = mount([worn(ROPE)]);
    const {use} = api.describeTile(pos).items!;
    expect(api.useTile(far)).toBe(false);
    things[0] = {kind:'item', item:{id:DIRT}};
    expect(api.useTile(pos, undefined, use)).toBe(false);
    expect(sent).toEqual([]);
    expect(api.useTile(pos, undefined, things[0].item)).toBe(true);
    api.destroy();
  });
});
