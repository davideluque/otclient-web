// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindInteractions, type ThingRef } from '../lib/jamera/interactions';
import { ContainerManager } from '../lib/containers';
import { carriedThings } from '../lib/jamera/carriedThings';
import { bindContainers } from '../lib/jamera/containerBinding';
import { bindInventory } from '../lib/jamera/inventoryBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { containerSlotPosition, inventorySlotPosition } from '../lib/net/common/virtualPosition';
import { setItemWireFlags, resetItemWireFlags } from '../lib/net/common/itemFlags';
import { ThingCategory } from '../lib/dat';
import type { DatFile } from '../lib/dat';
import type { GameClient } from '../lib/net/common/GameClient';
import type { Application } from 'pixi.js';
import { GameWorld } from '../lib/GameWorld';
import type { MapTile } from '../lib/net/common/types';

document.elementFromPoint = () => null; // Not in jsdom.

const ROPE_ID = 3031; // 0x0bd7
const BAG_ID = 2853; // 0x0b25

describe('crosshair (use-with) mode', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const ropeFrom: ThingRef = { position: containerSlotPosition(2, 1), thingId: ROPE_ID, stackPos: 1 };
  const armedPacket = [
    0x83,
    0xff, 0xff, 0x42, 0x00, 0x01,
    0xd7, 0x0b,
    0x01,
    0x64, 0x00, 0xc8, 0x00, 0x07, // the tapped tile (player tile at screen center)
    0xc3, 0x07, // its top thing, id 1987
    0x00, // at stackpos 0
  ];

  function mount(tileOverride?: MapTile) {
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    document.body.appendChild(canvas);
    const tile: MapTile = tileOverride ?? {
      x: 100,
      y: 200,
      z: 7,
      things: [{ kind: 'item', item: { id: 1987 } }],
      items: [{ id: 1987 }],
      creatures: [],
    };
    const liveApp = { canvas, screen: { width: 800, height: 600 } } as unknown as Application;
    const liveWorld = Object.assign(new GameWorld(new GameProtocol()), {
      playerX: 100, playerY: 200, playerZ: 7, playerCreatureId: 1,
      getTile: () => tile,
      canSee: () => true,
      getCreature: (id: number) => tile.creatures.find(c => c.id === id),
    });
    const sent: number[][] = [];
    const client = {
      getProtocol: () => new GameProtocol(),
      send: (p: { toUint8Array(): Uint8Array }) => sent.push([...p.toUint8Array()]),
    } as unknown as GameClient;
    // Every tile is plain walkable ground (id 1987, no blocking attrs).
    const datIndex = new Map([[1987, { id: 1987, attrs: new Map() }]]) as never;
    const handle = bindInteractions(client, liveWorld, liveApp, datIndex);
    const touch = (type: string, pointerId: number, clientX: number, clientY: number) =>
      canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, clientX, clientY, bubbles: true }));
    const tap = (clientX: number, clientY: number) => {
      touch('pointerdown', 1, clientX, clientY);
      touch('pointerup', 1, clientX, clientY);
    };
    return { handle, canvas, sent, touch, tap, world: liveWorld };
  }

  const hint = (): HTMLElement | null => document.querySelector('.use-with-hint');

  it('armed tap sends the exact 0x83 (container slot → tile top thing), disarms, and the next tap walks again', () => {
    const { handle, canvas, sent, tap } = mount();
    handle.armUseWith(ropeFrom);
    expect(hint()).not.toBeNull();
    expect(canvas.style.cursor).toBe('crosshair');

    tap(400, 300); // player tile at screen center
    expect(sent).toEqual([armedPacket]);
    expect(hint()).toBeNull();
    expect(canvas.style.cursor).toBe('');

    tap(400 + 64, 300); // disarmed: back to tap-to-walk
    expect(sent[1]).toEqual([0x64, 2, 1, 1]);
    handle.destroy();
  });

  it('armed desktop click fires the 0x83 instead of walking', () => {
    const { handle, canvas, sent } = mount();
    handle.armUseWith(ropeFrom);
    canvas.dispatchEvent(new MouseEvent('click', { button: 0, clientX: 400, clientY: 300, bubbles: true }));
    expect(sent).toEqual([armedPacket]);
    handle.destroy();
  });

  it('the hint ✕ and cancelUseWith disarm without sending; taps walk again', () => {
    const { handle, sent, tap } = mount();
    handle.armUseWith(ropeFrom);
    hint()!.querySelector('button')!.click();
    expect(hint()).toBeNull();

    handle.armUseWith(ropeFrom);
    handle.cancelUseWith();
    expect(hint()).toBeNull();

    tap(400 + 64, 300);
    expect(sent).toEqual([[0x64, 2, 1, 1]]);
    handle.destroy();
  });

  it('a long-press while armed cancels the mode instead of looking', () => {
    const { handle, sent, touch } = mount();
    handle.armUseWith(ropeFrom);
    touch('pointerdown', 1, 400, 300);
    vi.advanceTimersByTime(600);
    touch('pointerup', 1, 400, 300);
    expect(sent).toEqual([]);
    expect(hint()).toBeNull();
    handle.destroy();
  });

  it('a press that began before the item was armed is not its target: a hotkey needs no free finger (#465)', () => {
    const { handle, canvas, sent, touch, tap } = mount();
    touch('pointerdown', 1, 400 + 64, 300);
    handle.armUseWith(ropeFrom);
    touch('pointerup', 1, 400 + 64, 300);
    expect(sent).toEqual([]);
    expect(hint()).not.toBeNull();
    // The same with another item in between, and with the mouse.
    touch('pointerdown', 1, 400 + 64, 300);
    handle.armUseWith(ropeFrom);
    touch('pointerup', 1, 400 + 64, 300);
    vi.advanceTimersByTime(1000);
    const mouse = { button: 0, clientX: 400 + 64, clientY: 300, bubbles: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', pointerId: 9, isPrimary: true, ...mouse }));
    handle.armUseWith(ropeFrom);
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', pointerId: 9, isPrimary: true, ...mouse }));
    canvas.dispatchEvent(new MouseEvent('click', mouse));
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1000);
    tap(400, 300);
    expect(sent).toEqual([armedPacket]);
    handle.destroy();
  });

  it('re-arming replaces the pending source without stacking hints', () => {
    const { handle, sent, tap } = mount();
    handle.armUseWith({ position: containerSlotPosition(0, 0), thingId: BAG_ID, stackPos: 0 });
    handle.armUseWith(ropeFrom);
    expect(document.querySelectorAll('.use-with-hint')).toHaveLength(1);
    tap(400, 300);
    expect(sent).toEqual([armedPacket]);
    handle.destroy();
  });

  it('destroy removes the hint and cursor of an armed mode', () => {
    const { handle, canvas } = mount();
    handle.armUseWith(ropeFrom);
    handle.destroy();
    expect(hint()).toBeNull();
    expect(canvas.style.cursor).toBe('');
  });

  it('armed trade taps a creature once and sends the offered item plus player id', () => {
    const playerId = 0x10203040;
    const tile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [{ kind: 'creature', creature: { id: playerId } as never }],
      items: [], creatures: [{ id: playerId } as never],
    };
    const { handle, sent, tap } = mount(tile);
    handle.armTrade(ropeFrom);
    expect(hint()?.textContent).toContain('Tap a player to trade');
    tap(400, 300);
    expect(sent).toEqual([[
      0x7d,
      0xff, 0xff, 0x42, 0x00, 0x01,
      0xd7, 0x0b, 0x01,
      0x40, 0x30, 0x20, 0x10,
    ]]);
    expect(hint()).toBeNull();
    handle.destroy();
  });

  it('a trade can begin with the player: the next carried item goes to them, once', () => {
    const playerId = 0x10203040, { handle, sent, tap, world } = mount();
    vi.spyOn(world, 'getCreature').mockImplementation(id => id === playerId ? { id, z: 7, health: 100 } as never : undefined);
    expect(handle.offerItem(ropeFrom)).toBe(false);
    handle.armPartner(playerId, 'Alice');
    expect(hint()?.textContent).toContain('Choose an item to trade with Alice');
    expect(handle.offerItem(ropeFrom)).toBe(true);
    expect(sent).toEqual([[0x7d, 0xff, 0xff, 0x42, 0x00, 0x01, 0xd7, 0x0b, 0x01, 0x40, 0x30, 0x20, 0x10]]);
    expect(handle.offerItem(ropeFrom)).toBe(false);
    // A tap on the map is "never mind", and does not walk.
    handle.armPartner(playerId, 'Alice');
    tap(400 + 64, 300);
    expect(hint()).toBeNull();
    expect(handle.offerItem(ropeFrom)).toBe(false);
    expect(sent).toHaveLength(1);
    handle.destroy();
  });
});

describe('an armed item in a bag that changes (#976)', () => {
  const RUNE = 200;
  afterEach(() => vi.useRealTimers());
  function start(kind: 'use' | 'trade', creatureId = 0x10203040) {
    vi.useFakeTimers();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const player = { id: creatureId } as never;
    const tile = { x: 100, y: 200, z: 7, things: [{ kind: 'creature', creature: player }], items: [], creatures: [player] } as unknown as MapTile;
    const world = { playerX: 100, playerY: 200, playerZ: 7, playerCreatureId: 1, getTile: () => tile, getCreature: () => ({ x: 100, y: 200, z: 7 }) } as unknown as GameWorld;
    const sent: number[][] = [];
    const client = { getProtocol: () => new GameProtocol(), send: (p: { toUint8Array(): Uint8Array }) => sent.push([...p.toUint8Array()]) } as unknown as GameClient;
    const manager = new ContainerManager(), onTooLate = vi.fn(), attacked = vi.fn();
    const handle = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application, undefined,
      { carried: () => carriedThings(manager, new Map()), onTooLate, onCreatureTap: attacked });
    manager.open({ containerId: 1, containerItemId: BAG_ID, name: 'bag', capacity: 8, hasParent: false, items: [{ id: RUNE }, { id: RUNE }] });
    const from = { position: containerSlotPosition(1, 1), thingId: RUNE, stackPos: 1 };
    if (kind === 'use') handle.armUseWith(from); else handle.armTrade(from);
    const touch = (type: string) => canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 1, clientX: 400, clientY: 300 }));
    const tap = () => { touch('pointerdown'); touch('pointerup'); };
    /** The slot of the bag that the server was told, or none. */
    const slots = () => sent.map(packet => [packet[3], packet[5], packet[8]]);
    return { handle, manager, onTooLate, attacked, tap, touch, slots };
  }

  it.each(['use', 'trade'] as const)('%s goes with the item to its new place', kind => {
    const t = start(kind);
    t.manager.addItem(1, { id: RUNE }); // Loot: it comes first, and the others move on.
    t.tap();
    expect(t.slots()).toEqual([[0x41, 2, 2]]);
    expect(t.onTooLate).not.toHaveBeenCalled();
    t.handle.destroy();
  });

  it.each([
    ['is taken out, and another of its kind moves up', (manager: ContainerManager) => { manager.addItem(1, { id: RUNE }); manager.removeItem(1, 2); }],
    ['becomes another item', (manager: ContainerManager) => manager.updateItem(1, 1, { id: RUNE + 1 })],
    ['goes with its bag', (manager: ContainerManager) => manager.close(1)],
  ])('nothing is used when it %s', (_, change) => {
    for (const kind of ['use', 'trade'] as const) {
      const t = start(kind);
      change(t.manager);
      vi.advanceTimersByTime(200);
      expect(document.querySelector('.use-with-hint')).toBeNull();
      expect(t.onTooLate).toHaveBeenCalledOnce();
      t.handle.destroy();
      // The tap can come before the next look at the bag.
      const atOnce = start(kind);
      change(atOnce.manager);
      atOnce.tap();
      expect(atOnce.slots()).toEqual([]);
      expect(atOnce.onTooLate).toHaveBeenCalledOnce();
      atOnce.handle.destroy();
    }
  });

  it('goes with an arrow in the quiver that stays open in the background, and ends with it', () => {
    for (const gone of [false, true]) {
      const t = start('use'), id = t.manager.askKept(BAG_ID)!;
      t.manager.open({ containerId: id, containerItemId: BAG_ID, name: 'quiver', capacity: 8, hasParent: false, items: [{ id: RUNE }] });
      expect(t.manager.list.some(window => window.id === id)).toBe(false);
      t.handle.armUseWith({ position: containerSlotPosition(id, 0), thingId: RUNE, stackPos: 0 });
      t.manager.addItem(id, { id: RUNE });
      if (gone) t.manager.removeItem(id, 1);
      t.tap();
      expect(t.slots()).toEqual(gone ? [] : [[0x40 + id, 1, 1]]);
      expect(t.onTooLate).toHaveBeenCalledTimes(gone ? 1 : 0);
      t.handle.destroy();
    }
  });

  it('a tap that began as aiming does nothing when the item goes before the release', () => {
    for (const kind of ['use', 'trade'] as const) {
      const t = start(kind, 0x40000001);
      t.touch('pointerdown');
      t.manager.close(1);
      vi.advanceTimersByTime(200);
      t.touch('pointerup');
      expect(t.slots()).toEqual([]);
      expect(t.attacked).not.toHaveBeenCalled();
      expect(t.onTooLate).toHaveBeenCalledOnce();
      t.handle.destroy();
    }
  });
});

describe('action-sheet arming', () => {
  beforeEach(() => {
    const frameGroup = {
      width: 1, height: 1, exactSize: 32, layers: 1,
      numPatternX: 1, numPatternY: 1, numPatternZ: 1,
      animationPhases: 1, spriteIds: [1],
    };
    setItemWireFlags({
      signature: 0,
      itemCount: BAG_ID,
      creatureCount: 0,
      effectCount: 0,
      missileCount: 0,
      items: [{ id: BAG_ID, category: ThingCategory.Item, attrs: new Map(), frameGroup }],
      creatures: [],
      effects: [],
      missiles: [],
    } as unknown as DatFile);
  });
  afterEach(() => {
    resetItemWireFlags();
    document.body.replaceChildren();
  });

  function makeClient() {
    const protocol = new GameProtocol();
    const dispatcher = new PacketDispatcher();
    const client = {
      getProtocol: () => protocol,
      getDispatcher: () => dispatcher,
      send: () => {},
    } as unknown as GameClient;
    return { client, dispatcher };
  }

  function sheetButton(label: string): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('.action-sheet button')]
      .find((b) => b.textContent === label);
  }

  it('container item sheet offers Use with… and arms with the slot\'s virtual position', () => {
    const { client, dispatcher } = makeClient();
    const armed: ThingRef[] = [];
    bindContainers(client, document.body, { armUseWith: (from) => armed.push(from) });
    const open = new OutputPacket();
    open.addU8(0x6e);
    open.addU8(3); // cid
    open.addU16(BAG_ID);
    open.addString('Dead Rat');
    open.addU8(6);
    open.addU8(0);
    open.addU8(2);
    open.addU16(BAG_ID);
    open.addU16(BAG_ID);
    dispatcher.dispatch(new InputPacket(open.toArrayBuffer()));

    document.querySelectorAll<HTMLElement>('.container-pane .cell.filled')[1].click();
    sheetButton('Use with…')!.click();

    expect(armed).toEqual([{ position: containerSlotPosition(3, 1), thingId: BAG_ID, stackPos: 1 }]);
    expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  });

  it('inventory slot sheet offers Use with… and arms with the equipment slot; both sheets omit it without a provider', () => {
    const { client, dispatcher } = makeClient();
    const armed: ThingRef[] = [];
    bindInventory(client, document.body, { armUseWith: (from) => armed.push(from) });
    const set = new OutputPacket();
    set.addU8(0x78);
    set.addU8(10); // ammo slot
    set.addU16(BAG_ID);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));

    document.querySelector<HTMLElement>('.inventory-pane .slot.filled')!.click();
    sheetButton('Use with…')!.click();
    expect(armed).toEqual([{ position: inventorySlotPosition(10), thingId: BAG_ID, stackPos: 10 }]);

    document.body.replaceChildren();
    const bare = makeClient();
    bindInventory(bare.client, document.body);
    bare.dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));
    document.querySelector<HTMLElement>('.inventory-pane .slot.filled')!.click();
    expect(sheetButton('Use with…')).toBeUndefined();
  });

  it('item sheets expose Trade with… only when a trade arming provider exists', () => {
    const { client, dispatcher } = makeClient();
    const armed: ThingRef[] = [];
    bindInventory(client, document.body, { armTrade: (from) => armed.push(from) });
    const set = new OutputPacket();
    set.addU8(0x78);
    set.addU8(10);
    set.addU16(BAG_ID);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));
    document.querySelector<HTMLElement>('.inventory-pane .slot.filled')!.click();
    sheetButton('Trade with…')!.click();
    expect(armed).toEqual([{
      position: inventorySlotPosition(10), thingId: BAG_ID, stackPos: 10,
    }]);
  });

  it('item sheets offer Rotate only when the dat marks the item Rotatable, sending 0x85', () => {
    const sent: number[][] = [];
    const { client, dispatcher } = makeClient();
    (client as unknown as { send: (p: { toUint8Array(): Uint8Array }) => void }).send = (p) => sent.push([...p.toUint8Array()]);
    bindInventory(client, document.body, { isRotatable: (id) => id === BAG_ID });
    const set = (slot: number, id: number) => {
      const p = new OutputPacket();
      p.addU8(0x78);
      p.addU8(slot);
      p.addU16(id);
      dispatcher.dispatch(new InputPacket(p.toArrayBuffer()));
    };
    set(10, 1987);
    document.querySelector<HTMLElement>('.inventory-pane .slot.filled')!.click();
    expect(sheetButton('Rotate')).toBeUndefined();
    document.body.querySelector('.action-sheet .cancel')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    set(10, BAG_ID);
    document.querySelector<HTMLElement>('.inventory-pane .slot.filled')!.click();
    sheetButton('Rotate')!.click();
    expect(sent).toEqual([[0x85, 0xff, 0xff, 0x0a, 0x00, 0x00, 0x25, 0x0b, 10]]);
  });

  it('container sheets hide Rotate without a provider and send 0x85 with the slot position', () => {
    const sent: number[][] = [];
    const { client, dispatcher } = makeClient();
    (client as unknown as { send: (p: { toUint8Array(): Uint8Array }) => void }).send = (p) => sent.push([...p.toUint8Array()]);
    bindContainers(client, document.body, { isRotatable: (id) => id === BAG_ID });
    const open = new OutputPacket();
    open.addU8(0x6e); open.addU8(3); open.addU16(BAG_ID); open.addString('Bag');
    open.addU8(6); open.addU8(0); open.addU8(1); open.addU16(BAG_ID);
    dispatcher.dispatch(new InputPacket(open.toArrayBuffer()));
    document.querySelectorAll<HTMLElement>('.container-pane .cell.filled')[0].click();
    sheetButton('Rotate')!.click();
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x85);
    expect(sent[0].slice(1, 6)).toEqual([0xff, 0xff, 0x43, 0x00, 0x00]); // container 3, slot 0
    expect(sent[0].slice(6)).toEqual([0x25, 0x0b, 0]);
  });
});
