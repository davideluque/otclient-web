// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as GameProtocol860 } from '../lib/net/8.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import type { WirePosition } from '../lib/net/common/types';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../lib/net/common/virtualPosition';

// A body on the floor has no outer bag. An 8.60 server says it has one, because the tile is around it.

const BAG = 2853, BODY = 2813, CLOSE = 0x87, UP = 0x88;
const tile: WirePosition = { x: 100, y: 100, z: 7 };

beforeEach(() => setItemWireFlags({ items: [] }));
afterEach(() => { document.body.replaceChildren(); resetItemWireFlags(); });

describe.each([
  ['7.6', () => new GameProtocol(), false],
  ['8.60', () => new GameProtocol860(), true],
])('what lies on the floor (%s)', (_, make, tileIsParent) => {
  function start() {
    const dispatcher = new PacketDispatcher(), sent: number[][] = [];
    const client = {
      getProtocol: () => protocol, getDispatcher: () => dispatcher,
      send: (packet: { toUint8Array(): Uint8Array }) => { sent.push([...packet.toUint8Array()]); },
    } as unknown as GameClient;
    const protocol = make();
    const binding = bindContainers(client, document.body, { isContainer: id => id === BAG }), { manager } = binding;
    /** The server describes a window, as it does for something on the floor, in a bag or on the player. */
    const says = (id: number, where: 'floor' | 'bag' | 'worn', { items = [BAG], kind = where === 'floor' ? BODY : BAG, before = [] as number[] } = {}) => {
      const out = new OutputPacket();
      for (const byte of before) out.addU8(byte);
      out.addU8(0x6e); out.addU8(id); out.addU16(kind); out.addString(where); out.addU8(8);
      out.addU8(where === 'bag' || where === 'floor' && tileIsParent ? 1 : 0);
      out.addU8(items.length);
      for (const item of items) out.addU16(item);
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    };
    const closed = (id: number) => { dispatcher.dispatch(new InputPacket(new Uint8Array([0x6f, id]).buffer)); };
    const button = (id: number, name: string) =>
      document.querySelector<HTMLButtonElement>(`.container-pane [data-container-id="${id}"] [aria-label="${name}"]`);
    const open = (from: WirePosition, where: 'floor' | 'bag' | 'worn') => {
      const id = manager.nextFreeId(false, where === 'worn', from)!;
      says(id, where);
      return id;
    };
    /** Opens the bag in the first slot in the same window, as the menu does it. */
    const openInside = (id: number) => {
      document.querySelector<HTMLElement>(`[data-container-id="${id}"] .cell.filled`)!.click();
      [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Open')!.click();
    };
    return { ...binding, sent, says, closed, open, openInside, up: (id: number) => button(id, 'Up'), close: (id: number) => button(id, 'Close')!.click() };
  }

  it('a body has no Up, one press closes it, and the next one opens at once', () => {
    const t = start(), first = t.open(tile, 'floor');
    expect(t.up(first)).toBeNull();
    t.close(first);
    expect(t.sent).toEqual([[CLOSE, first]]);
    const next = t.open({ ...tile, x: 101 }, 'floor'); // Before the server has answered.
    expect(next).not.toBe(first);
    t.closed(first);
    expect(t.manager.shown.map(({ id }) => id)).toEqual([next]);
    expect(t.up(next)).toBeNull();
  });

  it('a bag in a body leads up to the body, and there is nothing above that', () => {
    const t = start(), id = t.open(tile, 'floor');
    for (let round = 0; round < 2; round++) {
      t.openInside(id);
      t.says(id, 'bag');
      t.up(id)!.click();
      expect(t.sent.at(-1)).toEqual([UP, id]);
      t.says(id, 'floor');
      expect(t.up(id)).toBeNull();
    }
  });

  it('a bag in a body leads up from a window of its own too', () => {
    const t = start(), body = t.open(tile, 'floor'), bag = t.open(containerSlotPosition(body, 0), 'bag');
    t.close(body);
    t.closed(body);
    t.up(bag)!.click();
    t.says(bag, 'floor');
    expect(t.up(bag)).toBeNull();
  });

  it('Up twice, faster than the server answers, ends at the body', () => {
    const t = start(), id = t.open(tile, 'floor');
    for (let deep = 0; deep < 2; deep++) { t.openInside(id); t.says(id, 'bag'); }
    t.up(id)!.click(); t.up(id)!.click();
    t.says(id, 'bag');
    expect(t.up(id)).not.toBeNull();
    t.says(id, 'floor');
    expect(t.up(id)).toBeNull();
  });

  it('a bag in the backpack leads up to the backpack', () => {
    const t = start(), id = t.open(inventorySlotPosition(PLAYER_BACKPACK_SLOT), 'worn');
    expect(t.up(id)).toBeNull();
    t.openInside(id);
    t.says(id, 'bag');
    t.up(id)!.click();
    expect(t.sent.at(-1)).toEqual([UP, id]);
    t.says(id, 'worn');
    expect(t.up(id)).toBeNull();
    const own = t.open(containerSlotPosition(id, 0), 'bag');
    expect(t.up(own)).not.toBeNull();
  });

  it('a bag on the floor is like a body, until it is picked up into another bag', () => {
    const t = start(), id = t.manager.nextFreeId(false, false, tile)!;
    t.says(id, 'floor', { kind: BAG });
    expect(t.up(id)).toBeNull();
    t.says(id, 'floor', { kind: BAG }); // Described again, for example because somebody pushed it.
    expect(t.up(id)).toBeNull();
    t.manager.tookOffFloor(BAG, tile);
    // The server need not describe it again: then what it said before counts.
    expect(t.up(id) !== null).toBe(tileIsParent);
    t.says(id, 'bag');
    expect(t.up(id)).not.toBeNull();
  });

  it('a bag in one that is picked up leads up to it, and from there to the backpack', () => {
    const t = start(), id = t.open(tile, 'floor');
    t.openInside(id);
    t.says(id, 'bag');
    t.manager.tookOffFloor(BODY, tile);
    t.up(id)!.click();
    t.says(id, 'bag', { kind: BODY }); // It lies in the backpack now.
    expect(t.up(id)).not.toBeNull();
  });

  it('a bag that is picked up before its window comes is not on the floor any more', () => {
    const t = start(), id = t.manager.nextFreeId(false, false, tile)!, other = t.manager.nextFreeId(false, false, { ...tile, x: 101 })!;
    t.manager.tookOffFloor(BAG, tile);
    t.says(id, 'bag');
    expect(t.up(id)).not.toBeNull();
    t.says(other, 'floor'); // The one beside it still is.
    expect(t.up(other)).toBeNull();
  });

  it('nothing is known of a window that the server opens by itself, also under a number used before', () => {
    const t = start(), known = t.open(tile, 'floor');
    t.close(known); t.closed(known);
    t.says(known, 'floor');
    expect(t.up(known) !== null).toBe(tileIsParent);
    expect(t.manager.get(known)).not.toHaveProperty('onFloor');
    t.says(known, 'bag');
    expect(t.up(known)).not.toBeNull();
  });

  it('a new body is known when it takes the place of another window', () => {
    const t = start();
    for (let id = 0; id < 16; id++) t.says(id, 'bag');
    expect(t.open(tile, 'floor')).toBe(0);
    expect(t.up(0)).toBeNull();
  });

  it('is only certain while every answer is the one that was awaited', () => {
    // The body can be described again, together with a thing that leaves it, before the bag in it comes.
    const t = start(), id = t.open(tile, 'floor');
    t.openInside(id);
    t.says(id, 'floor', { items: [], before: [0x72, id, 0] });
    t.says(id, 'bag');
    expect(t.up(id)).not.toBeNull();
    t.up(id)!.click();
    t.says(id, 'floor');
    expect(t.up(id)).toBeNull();
    // The server refused something: perhaps that was the bag, and then the answer is another one.
    t.openInside(id);
    t.refused();
    t.says(id, 'bag');
    expect(t.up(id)).not.toBeNull();
    expect(t.manager.get(id)).not.toHaveProperty('onFloor');
  });
});
