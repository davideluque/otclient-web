import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { ContainerManager } from '../lib/containers';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { registerWireSkips } from '../lib/net/7.6/wireSkips';
import { setItemWireFlags, resetItemWireFlags } from '../lib/net/common/itemFlags';
import { ThingCategory, DatAttr } from '../lib/dat';
import type { DatFile } from '../lib/dat';
import type { GameClient } from '../lib/net/common/GameClient';

const STACKABLE_ID = 3031;
const BAG_ID = 2853;

function makeDat(): DatFile {
  const frameGroup = {
    width: 1, height: 1, exactSize: 32, layers: 1,
    numPatternX: 1, numPatternY: 1, numPatternZ: 1,
    animationPhases: 1, spriteIds: [1],
  };
  return {
    signature: 0,
    itemCount: STACKABLE_ID,
    creatureCount: 0,
    effectCount: 0,
    missileCount: 0,
    items: [
      { id: BAG_ID, category: ThingCategory.Item, attrs: new Map(), frameGroup },
      { id: STACKABLE_ID, category: ThingCategory.Item, attrs: new Map([[DatAttr.Stackable, true]]), frameGroup },
    ],
    creatures: [],
    effects: [],
    missiles: [],
  } as unknown as DatFile;
}

beforeEach(() => setItemWireFlags(makeDat()));
afterEach(() => resetItemWireFlags());

function makeClient() {
  const protocol = new GameProtocol();
  const dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
  } as unknown as GameClient;
  return { client, dispatcher, protocol };
}

function openFrame(cid: number, name: string, items: Array<{ id: number; count?: number }>): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x6e);
  out.addU8(cid);
  out.addU16(BAG_ID);
  out.addString(name);
  out.addU8(8);
  out.addU8(0);
  out.addU8(items.length);
  for (const item of items) {
    out.addU16(item.id);
    if (item.count !== undefined) out.addU8(item.count);
  }
  return out;
}

describe('bindContainers', () => {
  it('requests closure of every open container and waits for the server confirmation', () => {
    const {client,dispatcher,protocol} = makeClient();
    const sent: ArrayBuffer[] = [];
    client.send = packet => { sent.push(packet.toArrayBuffer()); return true; };
    const binding = bindContainers(client);
    for (const id of [1,3]) dispatcher.dispatch(new InputPacket(openFrame(id,'Bag',[]).toArrayBuffer()));
    binding.closeAll();
    expect(sent).toEqual([1,3].map(id => protocol.containers.buildClose(id).toArrayBuffer()));
    expect(binding.manager.list).toHaveLength(2);
    binding.destroy();
  });

  it('overrides the wireSkips and mirrors a full open/add/update/remove/close cycle', () => {
    const { client, dispatcher } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindContainers(client);
    const events: number[] = [];
    binding.manager.subscribe(() => events.push(binding.manager.get(3)?.items.length ?? -1));

    dispatcher.dispatch(new InputPacket(openFrame(3, 'Dead Rat', [{ id: BAG_ID }]).toArrayBuffer()));
    expect(binding.manager.get(3)?.name).toBe('Dead Rat');

    // 0x70 add — prepends at slot 0
    const add = new OutputPacket();
    add.addU8(0x70);
    add.addU8(3);
    add.addU16(STACKABLE_ID);
    add.addU8(12);
    dispatcher.dispatch(new InputPacket(add.toArrayBuffer()));
    expect(binding.manager.get(3)?.items).toEqual([{ id: STACKABLE_ID, count: 12 }, { id: BAG_ID }]);

    // 0x71 update slot 1
    const update = new OutputPacket();
    update.addU8(0x71);
    update.addU8(3);
    update.addU8(1);
    update.addU16(STACKABLE_ID);
    update.addU8(99);
    dispatcher.dispatch(new InputPacket(update.toArrayBuffer()));
    expect(binding.manager.get(3)?.items[1]).toEqual({ id: STACKABLE_ID, count: 99 });

    // 0x72 remove slot 0
    const remove = new OutputPacket();
    remove.addU8(0x72);
    remove.addU8(3);
    remove.addU8(0);
    dispatcher.dispatch(new InputPacket(remove.toArrayBuffer()));
    expect(binding.manager.get(3)?.items).toEqual([{ id: STACKABLE_ID, count: 99 }]);

    // 0x6F close
    const close = new OutputPacket();
    close.addU8(0x6f);
    close.addU8(3);
    dispatcher.dispatch(new InputPacket(close.toArrayBuffer()));
    expect(binding.manager.get(3)).toBeUndefined();
    expect(events.length).toBe(5); // open, add, update, remove, close each notify
  });

  it('destroy() unregisters the handlers and clears state', () => {
    const { client, dispatcher } = makeClient();
    registerWireSkips(dispatcher, client.getProtocol());
    const binding = bindContainers(client);

    dispatcher.dispatch(new InputPacket(openFrame(0, 'Backpack', []).toArrayBuffer()));
    expect(binding.manager.get(0)).toBeDefined();
    binding.destroy();
    expect(binding.manager.get(0)).toBeUndefined();
  });
});

describe('ContainerManager', () => {
  it('re-open on the same id replaces the window in place (up-arrow rebind)', () => {
    const manager = new ContainerManager();
    manager.open({ containerId: 1, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: true, items: [{ id: STACKABLE_ID, count: 5 }] });
    manager.open({ containerId: 1, containerItemId: BAG_ID, name: 'Backpack', capacity: 20, hasParent: false, items: [] });
    expect(manager.list).toHaveLength(1);
    expect(manager.get(1)?.name).toBe('Backpack');
    expect(manager.get(1)?.items).toEqual([]);
  });

  it('ignores updates for unknown ids and out-of-range slots', () => {
    const manager = new ContainerManager();
    manager.updateItem(9, 0, { id: BAG_ID });
    manager.removeItem(9, 0);
    manager.open({ containerId: 0, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    manager.updateItem(0, 2, { id: BAG_ID });
    manager.removeItem(0, 2);
    expect(manager.get(0)?.items).toEqual([]);
  });

  it('nextFreeId picks the first gap and falls back to 0 when all 16 are open', () => {
    const manager = new ContainerManager();
    expect(manager.nextFreeId()).toBe(0);
    for (let id = 0; id <= 15; id++) {
      manager.open({ containerId: id, containerItemId: BAG_ID, name: `C${id}`, capacity: 8, hasParent: false, items: [] });
    }
    expect(manager.nextFreeId()).toBe(0);
    manager.close(7);
    expect(manager.nextFreeId()).toBe(7);
  });

  it('does not replace a window for controller loot or reuse a pending controller reservation', () => {
    const manager = new ContainerManager();
    for (let id = 0; id < 16; id++) expect(manager.nextFreeId(true)).toBe(id);
    expect(manager.nextFreeId(true)).toBeNull();
    expect(manager.nextFreeId()).toBeNull();
    manager.open({containerId:1,containerItemId:BAG_ID,name:'Bag',capacity:8,hasParent:false,items:[]});
    expect(manager.nextFreeId()).toBe(1);
    expect(manager.nextFreeId(true)).toBeNull();
    // A request the server never answers does not keep its number for ever.
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now + 16_000);
    expect(manager.nextFreeId(true)).toBe(0);
    clock.mockRestore();
  });

  it('remembers which window was asked for from the worn backpack (#800)', () => {
    const manager = new ContainerManager();
    const bag = (containerId: number, hasParent = false) => ({ containerId, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent, items: [] });
    const ground = manager.nextFreeId()!, worn = manager.nextFreeId(false, true)!;
    manager.open(bag(ground));
    manager.open(bag(worn));
    expect(manager.get(ground)?.fromWornSlot).toBe(false);
    expect(manager.get(worn)?.fromWornSlot).toBe(true);
    // The server describes the same window again for a bag inside it and on the way back up.
    manager.open(bag(worn, true));
    manager.open(bag(worn));
    expect(manager.get(worn)?.fromWornSlot).toBe(true);
    // A window nobody here asked for could be anything.
    manager.open(bag(9));
    expect(manager.get(9)?.fromWornSlot).toBeUndefined();
    manager.close(worn);
    manager.open(bag(worn));
    expect(manager.get(worn)?.fromWornSlot).toBeUndefined();
  });

  it('knows a window that was asked to close until the server answers (#800)', () => {
    const manager = new ContainerManager();
    const bag = { containerId: 0, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] };
    manager.markClosing(0); // Nothing there: nothing to wait for.
    manager.open(bag);
    expect(manager.isClosing(0)).toBe(false);
    manager.markClosing(0);
    expect(manager.isClosing(0)).toBe(true);
    manager.close(0);
    manager.open(bag);
    expect(manager.isClosing(0)).toBe(false);
  });

  it('no longer shows a window from the moment it is asked to close (#891)', () => {
    const manager = new ContainerManager();
    const bag = { containerId: 0, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] };
    const drawn: number[][] = [];
    manager.open(bag);
    manager.open({ ...bag, containerId: 1 });
    manager.subscribe(() => drawn.push(manager.shown.map(c => c.id)));
    manager.markClosing(0);
    manager.markClosing(0);
    expect(drawn).toEqual([[1]]);
    // Sent before the server read the close: the window still goes.
    manager.open(bag);
    expect(manager.shown.map(c => c.id)).toEqual([1]);
    manager.close(0);
    manager.open(bag);
    expect(manager.shown.map(c => c.id)).toEqual([0, 1]);
  });

  it('does not show a replacement that was asked for before the close (#891)', () => {
    const manager = new ContainerManager();
    const bag = (containerId: number) => ({ containerId, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    for (let id = 0; id <= 15; id++) manager.open(bag(id));
    expect(manager.nextFreeId()).toBe(0);
    manager.markClosing(0);
    manager.open(bag(0));
    expect(manager.shown.map(c => c.id)).not.toContain(0);
    // Asked for after the close, it is a new window.
    expect(manager.nextFreeId()).toBe(0);
    manager.open(bag(0));
    expect(manager.shown.map(c => c.id)).toContain(0);
  });

  it('knows a replaced window by what was asked for last (#800)', () => {
    const manager = new ContainerManager();
    for (let id = 0; id <= 15; id++) manager.open({ containerId: id, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    expect(manager.nextFreeId(false, true)).toBe(0);
    manager.open({ containerId: 0, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    expect(manager.get(0)?.fromWornSlot).toBe(true);
  });

  it('reserves ids handed to pending opens until the server answers', () => {
    const manager = new ContainerManager();
    expect(manager.nextFreeId()).toBe(0);
    expect(manager.nextFreeId()).toBe(1);

    manager.open({ containerId: 0, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    expect(manager.nextFreeId()).toBe(2);

    manager.open({ containerId: 1, containerItemId: BAG_ID, name: 'Backpack', capacity: 20, hasParent: false, items: [] });
    expect(manager.list.map((container) => container.id)).toEqual([0, 1]);
  });
});

it('offers neither the locker nor the depot chest as a place to move things to, only its boxes', () => {
  const { client, dispatcher } = makeClient(), names: Record<number, string> = { 11: 'depot chest', 12: 'depot box I' };
  const binding = bindContainers(client, undefined, { nameOf: id => names[id] ?? null });
  const open = (id: number, name: string, ...items: number[]) =>
    dispatcher.dispatch(new InputPacket(openFrame(id, name, items.map(item => ({ id: item }))).toArrayBuffer()));
  open(1, 'Locker', 11);
  open(2, 'Depot Chest', 12);
  open(3, 'Depot Box I');
  open(4, 'Bag');
  expect(binding.bags().map(bag => bag.name)).toEqual(['Depot Box I', 'Bag']);
});
