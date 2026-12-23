// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { bindInteractions } from '../lib/jamera/interactions';
import { objectRolesFromOtb } from '../lib/jamera/objectRoles';
import { chooseInteractionTile, facingTile, type InteractionAim } from '../lib/gamepad/worldAim';
import { DatAttr, type ThingType } from '../lib/dat';
import { OtbFlags, OtbGroups, useableClientIds, moveableClientIds, type OtbFile } from '../lib/otb';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameWorld } from '../lib/GameWorld';
import { Direction } from '../lib/player';
import type { GameClient } from '../lib/net/common/GameClient';
import type { MapCreature, MapTile, WirePosition } from '../lib/net/common/types';
import type { OutputPacket } from '../lib/net/common/OutputPacket';

/**
 * The R3 rule table from #703, run through the client's real describeTile,
 * ground-use stack resolver and chooseInteractionTile. Item ids, DAT
 * attributes and OTB flags are the Jamera ones (server id in comments).
 */
const A = DatAttr;
const GROUND = 4526;
const WALL = 1050;            // a fixed, blocking bottom object without a script
const LADDER = 1948;          // 1386
const SIGN = 2012;            // 1429, standing sign
const HANGING_SIGN = 2023;    // 1440, hangs on a wall
const SIGN_2 = 2024;          // 1441, the other hanging sign
const BLACKBOARD = 2598;      // 1811, readable (writable) blackboard
const BUSH_FULL = 3699;       // 2785, scripted
const BUSH_EMPTY = 3700;      // 2786
const BERRIES = 3588;         // 2677, food
const SWORD = 3264;           // 2376, not food
const CORPSE = 4240;          // a corpse (DAT Container)
const CORPSE_2 = 4241;
const DOOR_CLOSED = 1628;     // 1209
const DOOR_OPEN = 1630;       // 1211
const LEVER = 2772;           // 1945
const GRATE = 435;            // 430, sewer grate

const dat: [number, [number, number | boolean][]][] = [
  [GROUND, [[A.Ground, 100]]],
  [WALL, [[A.OnBottom, true], [A.NotWalkable, true], [A.NotMoveable, true]]],
  [LADDER, [[A.OnBottom, true], [A.ForceUse, true], [A.NotMoveable, true], [A.LensHelp, 1100]]],
  [SIGN, [[A.OnBottom, true], [A.NotWalkable, true], [A.NotMoveable, true], [A.LensHelp, 1111]]],
  [HANGING_SIGN, [[A.NotMoveable, true], [A.Hangable, true]]],
  [SIGN_2, [[A.NotMoveable, true], [A.Hangable, true]]],
  [BLACKBOARD, [[A.Writable, 200], [A.NotMoveable, true], [A.LensHelp, 1111]]],
  [BUSH_FULL, [[A.OnBottom, true], [A.NotWalkable, true], [A.NotMoveable, true]]],
  [BUSH_EMPTY, [[A.OnBottom, true], [A.NotWalkable, true], [A.NotMoveable, true]]],
  [BERRIES, [[A.Stackable, true], [A.Pickupable, true]]],
  [SWORD, [[A.Pickupable, true]]],
  [CORPSE, [[A.Container, true]]],
  [CORPSE_2, [[A.Container, true]]],
  [DOOR_CLOSED, [[A.OnBottom, true], [A.NotWalkable, true], [A.NotMoveable, true], [A.LensHelp, 1104]]],
  [DOOR_OPEN, [[A.OnTop, true], [A.NotMoveable, true], [A.LensHelp, 1104]]],
  [LEVER, [[A.NotMoveable, true], [A.LensHelp, 1103]]],
  [GRATE, [[A.NotMoveable, true], [A.LensHelp, 1101]]],
];
const datIndex = new Map(dat.map(([id, attrs]) => [id, {attrs: new Map(attrs)} as ThingType]));
const DIST_READ = OtbFlags.LookThrough; // FLAG_ALLOWDISTREAD in the 7.6 server
const otbItems: [server: number, client: number, group: number, flags: number][] = [
  [1386, LADDER, 0, OtbFlags.AlwaysOnTop],
  [1429, SIGN, 0, OtbFlags.BlockSolid | OtbFlags.AlwaysOnTop | DIST_READ],
  [1440, HANGING_SIGN, 0, OtbFlags.Hangable | DIST_READ],
  [1441, SIGN_2, 0, OtbFlags.Hangable | DIST_READ],
  [1811, BLACKBOARD, 0, OtbFlags.Readable | DIST_READ],
  [2785, BUSH_FULL, 0, OtbFlags.BlockSolid | OtbFlags.AlwaysOnTop],
  [2786, BUSH_EMPTY, 0, OtbFlags.BlockSolid | OtbFlags.AlwaysOnTop],
  [2677, BERRIES, 0, OtbFlags.Stackable | OtbFlags.Pickupable | OtbFlags.Moveable],
  [2376, SWORD, 0, OtbFlags.Pickupable | OtbFlags.Moveable],
  [1209, DOOR_CLOSED, OtbGroups.Door, OtbFlags.BlockSolid | OtbFlags.BlockProjectile | OtbFlags.AlwaysOnTop],
  [1211, DOOR_OPEN, OtbGroups.Door, OtbFlags.AlwaysOnTop],
];
const otb = {
  items: otbItems.map(([serverId, clientId, group, flags]) => ({serverId, clientId, group, flags})),
  serverToClient: new Map(otbItems.map(([s, c]) => [s, c])),
  serverIdToFlags: new Map(otbItems.map(([s, , , f]) => [s, f])),
} as unknown as OtbFile;

const SELF = 0x10000001;
const OTHER_PLAYER = 0x10000002;
const MONSTER = 0x40000001;
const NPC = 0x80000001;
const isMonster = (id: number) => (id >>> 28) === 4;
const isPlayer = (id: number) => (id >>> 28) === 1;
const isNpc = (id: number) => id !== SELF && !isMonster(id) && !isPlayer(id);

type Entry = number | {creature: number};
const self = {x: 100, y: 100, z: 7};

afterEach(() => vi.restoreAllMocks());

function orderOf(id: number): number {
  const attrs = datIndex.get(id)?.attrs;
  if (attrs?.has(A.Ground)) return 0;
  if (attrs?.has(A.OnBottom)) return 2;
  if (attrs?.has(A.OnTop)) return 3;
  return 4;
}

/** A tile in wire order. Down items are listed top (newest) first. */
function makeTile(position: WirePosition, entries: Entry[]): MapTile {
  const items = entries.filter((e): e is number => typeof e === 'number');
  const creatures = entries.filter((e): e is {creature: number} => typeof e !== 'number')
    .map(e => ({id: e.creature, name: e.creature === NPC ? 'Sam' : 'Someone'}) as MapCreature);
  const ground = items.filter(id => orderOf(id) === 0);
  const tops = items.filter(id => orderOf(id) > 0 && orderOf(id) < 4).sort((a, b) => orderOf(a) - orderOf(b));
  const downs = items.filter(id => orderOf(id) === 4);
  const things: MapTile['things'] = [
    ...[...ground, ...tops].map(id => ({kind: 'item' as const, item: {id}})),
    ...creatures.map(creature => ({kind: 'creature' as const, creature})),
    ...downs.map(id => ({kind: 'item' as const, item: {id}})),
  ];
  return {...position, items: things.flatMap(t => t.kind === 'item' ? [t.item] : []), creatures, things};
}

function decide(direction: number, front: Entry[], under: Entry[], targetId = 0): InteractionAim & {sent: number[][]; api: ReturnType<typeof bindInteractions>} {
  const protocol = new GameProtocol();
  const world = new GameWorld(protocol);
  world.setDatIndex(datIndex);
  Object.assign(world, {playerX: self.x, playerY: self.y, playerZ: self.z, playerCreatureId: SELF});
  const frontPos = direction <= 3 ? facingTile(self, direction as Direction) : null;
  const tiles = new Map<string, MapTile>();
  tiles.set('100,100', makeTile(self, [GROUND, ...under, {creature: SELF}]));
  if (frontPos) tiles.set(frontPos.x + ',' + frontPos.y, makeTile(frontPos, [GROUND, ...front]));
  vi.spyOn(world, 'getTile').mockImplementation((x, y, z) => z === 7 ? tiles.get(x + ',' + y) : undefined);
  const sent: number[][] = [];
  const client = {getProtocol: () => protocol, send: (p: OutputPacket) => sent.push([...p.toUint8Array()])} as unknown as GameClient;
  const api = bindInteractions(client, world, {canvas: document.createElement('canvas')} as unknown as Application, datIndex, {
    useableIds: useableClientIds(otb),
    moveableIds: moveableClientIds(otb),
    sceneryIds: new Set(otb.items.filter(i => i.group === OtbGroups.Door).map(i => i.clientId)),
    objectRoles: objectRolesFromOtb(otb),
  });
  const aim = chooseInteractionTile(self, direction, api.describeTile, {isMonster, isNpc, targetId});
  return Object.assign(aim, {sent, api});
}

const directions = [Direction.North, Direction.East, Direction.South, Direction.West] as const;
interface Row {
  name: string;
  front: Entry[];
  under?: Entry[];
  verb: string | null;
  where: 'front' | 'underfoot';
  method?: string;
  /** Item the server's Use (or Look) lands on. */
  thing?: number;
  hint?: string;
  other?: string;
  targetId?: number;
}
const rows: Row[] = [
  {name: 'monster in front', front: [{creature: MONSTER}], verb: 'Attack', where: 'front', method: 'attack'},
  {name: 'NPC in front', front: [{creature: NPC}], verb: 'Talk', where: 'front', method: 'talk'},
  {name: 'NPC standing on a sign', front: [SIGN, {creature: NPC}], verb: 'Talk', where: 'front'},
  {name: 'NPC in an open doorway', front: [DOOR_OPEN, {creature: NPC}], verb: 'Talk', where: 'front'},
  {name: 'NPC standing on a corpse', front: [{creature: NPC}, CORPSE], verb: 'Talk', where: 'front'},
  {name: 'player in front, corpse underfoot', front: [{creature: OTHER_PLAYER}], under: [CORPSE], verb: 'Open', where: 'underfoot', thing: CORPSE},
  {name: 'closed (or locked) door', front: [DOOR_CLOSED], verb: 'Open', where: 'front', method: 'use', thing: DOOR_CLOSED},
  {name: 'open door', front: [DOOR_OPEN], verb: 'Close', where: 'front', method: 'use', thing: DOOR_OPEN},
  {name: 'lever', front: [LEVER], verb: 'Use', where: 'front', thing: LEVER},
  {name: 'ladder in front', front: [LADDER], verb: 'Climb', where: 'front', thing: LADDER},
  {name: 'sewer grate in front', front: [GRATE], verb: 'Climb', where: 'front', thing: GRATE},
  {name: 'corpse in front', front: [CORPSE], verb: 'Open', where: 'front', thing: CORPSE},
  {name: 'several corpses: the top one', front: [CORPSE_2, CORPSE], verb: 'Open', where: 'front', thing: CORPSE_2},
  {name: 'full blueberry bush', front: [BUSH_FULL], verb: 'Use', where: 'front', thing: BUSH_FULL},
  {name: 'berries alone', front: [BERRIES], verb: 'Eat', where: 'front', thing: BERRIES},
  {name: 'berries on an empty bush', front: [BUSH_EMPTY, BERRIES], verb: 'Eat', where: 'front', thing: BERRIES},
  {name: 'berries on a full bush', front: [BUSH_FULL, BERRIES], verb: 'Use', where: 'front', thing: BUSH_FULL},
  {name: 'non-food item: pick up on hold only', front: [SWORD], verb: null, where: 'front', hint: 'Pick up'},
  {name: 'standing sign', front: [SIGN], verb: 'Read', where: 'front', method: 'look'},
  {name: 'sign hanging on a wall', front: [WALL, HANGING_SIGN], verb: 'Read', where: 'front', method: 'look'},
  {name: 'readable blackboard', front: [WALL, BLACKBOARD], verb: 'Read', where: 'front', method: 'use', thing: BLACKBOARD},
  {name: 'corpse lying on a sign', front: [SIGN, CORPSE], verb: 'Open', where: 'front', thing: CORPSE},
  {name: 'only a wall in front: Look, never a blind Use', front: [WALL], verb: 'Look', where: 'front', method: 'look'},
  {name: 'empty bush: a guess', front: [BUSH_EMPTY], verb: 'Look', where: 'front', method: 'look'},
  {name: 'nothing at all', front: [], verb: null, where: 'front'},
  {name: 'wall in front, ladder underfoot', front: [WALL], under: [LADDER], verb: 'Climb', where: 'underfoot', thing: LADDER, other: 'Look'},
  {name: 'item in front, ladder underfoot', front: [SWORD], under: [LADDER], verb: 'Climb', where: 'underfoot', thing: LADDER},
  {name: 'item lying on the ladder underfoot', front: [], under: [LADDER, SWORD], verb: 'Climb', where: 'underfoot', thing: LADDER},
  {name: 'corpse lying on the ladder underfoot', front: [], under: [LADDER, CORPSE], verb: 'Climb', where: 'underfoot', thing: LADDER},
  {name: 'door in front, ladder underfoot', front: [DOOR_CLOSED], under: [LADDER], verb: 'Open', where: 'front', thing: DOOR_CLOSED, other: 'Climb'},
  {name: 'sign in front, ladder underfoot', front: [SIGN], under: [LADDER], verb: 'Read', where: 'front', other: 'Climb'},
  {name: 'food in front, ladder underfoot', front: [BERRIES], under: [LADDER], verb: 'Eat', where: 'front', other: 'Climb'},
  {name: 'wall in front, berries underfoot', front: [WALL], under: [BERRIES], verb: 'Eat', where: 'underfoot', thing: BERRIES, other: 'Look'},
  {name: 'monster in front, ladder underfoot', front: [{creature: MONSTER}], under: [LADDER], verb: 'Attack', where: 'front', other: 'Climb'},
  {name: 'monster already the target, ladder underfoot', front: [{creature: MONSTER}], under: [LADDER], verb: 'Climb', where: 'underfoot',
    targetId: MONSTER, other: 'Attack'},
  {name: 'another monster is the target', front: [{creature: MONSTER}], under: [LADDER], verb: 'Attack', where: 'front',
    targetId: 0x40000099, other: 'Climb'},
  {name: 'a player in front is never attacked', front: [{creature: OTHER_PLAYER}], verb: null, where: 'front'},
];

describe('the R3 rule (#703)', () => {
  for (const row of rows) {
    it.each(directions)(row.name + ' (facing %d)', direction => {
      const aim = decide(direction, row.front, row.under ?? [], row.targetId);
      expect(aim.verb).toBe(row.verb);
      expect(aim.position).toEqual(row.where === 'front' ? facingTile(self, direction) : self);
      if (row.method) expect(aim.method).toBe(row.method);
      if (row.thing !== undefined) expect(aim.tile.useTarget?.thingId).toBe(row.thing);
      if (row.hint) expect(aim.hint?.label).toBe(row.hint);
      if (row.verb === null && !row.hint) expect(aim.hint?.binding ?? null).not.toBe('action:interact');
      expect(aim.other?.verb ?? null).toBe(row.other ?? null);
      if (row.verb === 'Attack') expect(aim.monsterId).toBe(MONSTER);
      if (row.verb === 'Talk') expect(aim.npcId).toBe(NPC);
      aim.api.destroy();
    });
  }

  it('names the hanging sign itself in the decision and offers Use on hold', () => {
    const aim = decide(Direction.North, [WALL, HANGING_SIGN], []);
    expect(aim.verb).toBe('Read');
    expect(aim.key).toContain(String(HANGING_SIGN));
    expect(aim.tile.use).toBe('use');
    const blank = decide(Direction.North, [WALL, SIGN_2], []);
    expect(blank.key).not.toBe(aim.key);
    aim.api.destroy();
    blank.api.destroy();
  });

  it('uses the tile underfoot only while the server facing is diagonal', () => {
    const aim = decide(7, [], [LADDER]);
    expect(aim.position).toEqual(self);
    expect(aim.verb).toBe('Climb');
    aim.api.destroy();
  });

  it('sends Use on the object the server picks, never on what lies on it', () => {
    const aim = decide(Direction.North, [], [LADDER, SWORD]);
    expect(aim.api.useTile(self)).toBe(true);
    const protocol = new GameProtocol();
    // Ground 0, ladder 1, the character 2, the sword 3: Use names the ladder.
    expect(aim.sent).toEqual([[...protocol.actions.buildUseItem(self, LADDER, 1, 0).toUint8Array()]]);
    aim.api.destroy();
  });

  it('reads a standing sign with Look, never with Use', () => {
    const aim = decide(Direction.East, [SIGN], []);
    expect(aim.method).toBe('look');
    expect(aim.api.lookAtTile(aim.position)).toBe(true);
    expect(aim.sent[0][0]).toBe(0x8c);
    aim.api.destroy();
  });
});
