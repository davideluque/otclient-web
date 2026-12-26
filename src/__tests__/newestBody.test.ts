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

const GROUND = 100, LADDER = 1948, RAT = 2813, WOLF = 2826;
const at = { x: 50, y: 50, z: 7 };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

/** Taps or double-clicks the player's tile. The server lists what is fixed there first, then the newest body. */
function use(protocol: Protocol76 | Protocol86, by: 'tap' | 'double-click', ...ids: number[]) {
  const things = [GROUND, ...ids].map(id => ({ kind: 'item' as const, item: { id } }));
  const world = Object.assign(new GameWorld(protocol), { playerX: at.x, playerY: at.y, playerZ: at.z,
    getTile: () => ({ ...at, things, items: things.map(thing => thing.item), creatures: [] }) });
  const datIndex = new Map(([[GROUND, [[DatAttr.Ground, 150]]], [LADDER, [[DatAttr.OnBottom, true], [DatAttr.ForceUse, true]]],
    [RAT, [[DatAttr.Container, true]]], [WOLF, [[DatAttr.Container, true]]]] as [number, [DatAttr, true][]][])
    .map(([id, attrs]) => [id, { attrs: new Map(attrs) } as unknown as ThingType]));
  world.setDatIndex(datIndex);
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const sent: number[][] = [];
  const client = { getProtocol: () => protocol, send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); } } as unknown as GameClient;
  const api = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application, datIndex,
    { useableIds: new Set([RAT, WOLF]), nextContainerId: () => 3 });
  const event = { pointerType: 'touch', pointerId: 1, clientX: 400, clientY: 300 };
  if (by === 'tap') for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, event));
  else canvas.dispatchEvent(new MouseEvent('dblclick', event));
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

it('opens the newest body on a ladder, or climbs where the server always takes the ladder', () => {
  const later = new Protocol86(), first = new Protocol76();
  expect(use(later, 'tap', LADDER, WOLF, RAT)).toEqual(packet(later, WOLF, 2));
  expect(use(first, 'tap', LADDER, WOLF, RAT)).toEqual(packet(first, LADDER, 1, 0));
});
