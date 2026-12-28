// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { DatAttr, type ThingType } from '../lib/dat';
import { GameWorld } from '../lib/GameWorld';
import { bindInteractions } from '../lib/jamera/interactions';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';

document.elementFromPoint = () => null; // Not in jsdom.

const GROUND = 100, LADDER = 1948, RAT = 2813, WOLF = 2826, FIXED = 1770, GRATE = 435;
const at = { x: 50, y: 50, z: 7 };
/** Something in the backpack to use on the tile. */
const BAG = { position: { x: 0xffff, y: 64, z: 2 }, thingId: 3003, stackPos: 2 };

/** How many tiles the player stands beside the tile. */
let away = 0;
beforeEach(() => { vi.useFakeTimers(); away = 0; });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

/** Taps, double-clicks, drags (one tile east) or uses an item from the backpack on the tile in the middle, where the player stands. The server lists what is fixed there first, then the newest body. */
function use(protocol: Protocol76 | Protocol86, by: 'tap' | 'double-click' | 'drag' | 'use-with', ...ids: number[]) {
  // Each a pile of its own size, so that a drag shows whose size it names.
  const things = [GROUND, ...ids].map((id, i) => ({ kind: 'item' as const, item: { id, count: i } }));
  const world = Object.assign(new GameWorld(protocol), { playerX: at.x + away, playerY: at.y, playerZ: at.z,
    getTile: () => ({ ...at, things, items: things.map(thing => thing.item), creatures: [] }) });
  const datIndex = new Map(([[GROUND, [[DatAttr.Ground, 150]]], [LADDER, [[DatAttr.OnBottom, true], [DatAttr.ForceUse, true], [DatAttr.LensHelp, 1100]]], [LADDER + 1, [[DatAttr.OnBottom, true]]],
    [GRATE, [[DatAttr.OnBottom, true], [DatAttr.LensHelp, 1101]]],
    [RAT, [[DatAttr.Container, true]]], [WOLF, [[DatAttr.Container, true]]]] as [number, [DatAttr, true | number][]][])
    .map(([id, attrs]) => [id, { attrs: new Map(attrs) } as unknown as ThingType]));
  world.setDatIndex(datIndex);
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const sent: number[][] = [];
  const client = { getProtocol: () => protocol, send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); } } as unknown as GameClient;
  const api = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application, datIndex,
    { useableIds: new Set([RAT, WOLF]), moveableIds: new Set([RAT, WOLF]), nextContainerId: () => 3, getSelfRenderPos: () => at });
  const event = { pointerType: 'touch', pointerId: 1, clientX: 400, clientY: 300 };
  if (by === 'use-with') { api.armUseWith(BAG); api.useWithTile(at); }
  else if (by === 'tap') for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, event));
  // The browser sends both clicks before it.
  else if (by === 'double-click') for (const [type, detail] of [['click', 1], ['click', 2], ['dblclick', 2]] as const)
    canvas.dispatchEvent(new MouseEvent(type, { ...event, detail, bubbles: true }));
  else for (const [type, x] of [['pointerdown', 400], ['pointermove', 432], ['pointerup', 432]] as const)
    canvas.dispatchEvent(new PointerEvent(type, { ...event, clientX: x }));
  api.destroy();
  return sent;
}
const packet = (protocol: Protocol76 | Protocol86, id: number, stackPos: number, window = 3) =>
  [[...protocol.actions.buildUseItem(at, id, stackPos, window).toUint8Array()]];

describe.each(['tap', 'double-click'] as const)('a %s on a tile with two bodies', by => {
  it.each([['of one kind', RAT, RAT], ['of two kinds', WOLF, RAT]])('opens the newest, which lies on top, where the server takes the place sent: %s', (_, newest, older) => {
    const protocol = new Protocol86();
    expect(use(protocol, by, newest, older)).toEqual(packet(protocol, newest, 1));
  });

  it('names the newest where the server picks it itself, and refuses any other', () => {
    const protocol = new Protocol76();
    expect(use(protocol, by, WOLF, RAT)).toEqual(packet(protocol, WOLF, 1));
  });
});

it('a tap on a way up out of reach uses that, though a body lies on it: the server walks there first', () => {
  away = 3;
  expect(use(new Protocol86(), 'tap', LADDER, WOLF)).toEqual(packet(new Protocol86(), LADDER, 1, 0));
  expect(use(new Protocol86(), 'tap', WOLF)).toHaveLength(1); // The server walks to a body.
});

// Leaving wins on every input. The body is in the menu of the tile.
describe.each(['tap', 'double-click'] as const)('a %s on a way up or down with bodies on it', by => {
  it.each([['7.6', new Protocol76()], ['8.6', new Protocol86()]])('climbs once: %s', (_, protocol) => {
    expect(use(protocol, by, LADDER, WOLF, RAT)).toEqual(packet(protocol, LADDER, 1, 0));
  });

  it('also through a grate, which does not say that one click uses it', () => {
    const protocol = new Protocol86();
    expect(use(protocol, by, GRATE, WOLF, RAT)).toEqual(packet(protocol, GRATE, 1, 0));
  });
});

describe('where the server picks the item itself, its choice counts', () => {
  const protocol = new Protocol76();
  it('a tap opens no body under something that cannot be used', () => {
    expect(use(protocol, 'tap', FIXED, WOLF, RAT)).toEqual([]);
  });

  it('a double-click names what the server uses, not the body below it', () => {
    expect(use(protocol, 'double-click', FIXED, WOLF, RAT)).toEqual(packet(protocol, FIXED, 1, 0));
  });

  it.each(['tap', 'double-click'] as const)('a %s sends nothing where a full tile may hide what it picks', by => {
    expect(use(protocol, by, ...Array<number>(9).fill(LADDER + 1))).toEqual([]);
  });
});

// 7.6 uses the item on exactly the place that is sent, and so do 8.60 and Canary where no creature stands.
it.each([['7.6', new Protocol76()], ['8.6', new Protocol86()]])('an item is used on the newest thing: %s', (_, protocol) => {
  const on = (id: number, stackPos: number) => [[...protocol.actions.buildUseItemWith(BAG.position, BAG.thingId, BAG.stackPos, at, id, stackPos).toUint8Array()]];
  expect(use(protocol, 'use-with', WOLF, RAT)).toEqual(on(WOLF, 1));
  expect(use(protocol, 'use-with', LADDER, WOLF, RAT)).toEqual(on(WOLF, 2));
  expect(use(protocol, 'use-with', LADDER)).toEqual(on(LADDER, 1)); // Nothing lies loose there.
  expect(use(protocol, 'use-with')).toEqual(on(GROUND, 0));
});

// For a move every server takes the newest loose thing, whatever place is sent. 8.6 and Canary refuse it when another one is named.
describe.each([['7.6', new Protocol76()], ['8.6', new Protocol86()]])('a drag from a tile with several things: %s', (_, protocol) => {
  const moved = (id: number, stackPos: number, count: number) =>
    [[...protocol.actions.buildMoveThing(at, id, stackPos, { ...at, x: at.x + 1 }, count).toUint8Array()]];

  it('takes the newest, which lies on top, and its own number', () => {
    expect(use(protocol, 'drag', WOLF, RAT)).toEqual(moved(WOLF, 1, 1));
    expect(use(protocol, 'drag', RAT, RAT)).toEqual(moved(RAT, 1, 1));
    expect(use(protocol, 'drag', LADDER, WOLF, RAT)).toEqual(moved(WOLF, 2, 2));
  });

  it('takes nothing from below a thing that cannot be moved', () => {
    expect(use(protocol, 'drag', FIXED, RAT)).toEqual([]);
  });
});
