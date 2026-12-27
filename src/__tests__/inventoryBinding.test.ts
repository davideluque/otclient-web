// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindInventory } from '../lib/jamera/inventoryBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { setItemWireFlags, resetItemWireFlags } from '../lib/net/common/itemFlags';
import type { GameClient } from '../lib/net/common/GameClient';
import type { DatFile } from '../lib/dat';
import { DatAttr, ThingCategory } from '../lib/dat';

const ARROWS_ID = 2544, VIAL_ID = 2874;

function makeClient() {
  const protocol = new GameProtocol();
  const dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
  } as unknown as GameClient;
  return { client, dispatcher };
}

beforeEach(() => {
  const frameGroup = {
    width: 1, height: 1, exactSize: 32, layers: 1,
    numPatternX: 1, numPatternY: 1, numPatternZ: 1,
    animationPhases: 1, spriteIds: [1],
  };
  setItemWireFlags({
    signature: 0, itemCount: ARROWS_ID, creatureCount: 0, effectCount: 0, missileCount: 0,
    items: [{ id: ARROWS_ID, category: ThingCategory.Item, attrs: new Map([[DatAttr.Stackable, true]]), frameGroup },
      { id: VIAL_ID, category: ThingCategory.Item, attrs: new Map([[DatAttr.FluidContainer, true]]), frameGroup }],
    creatures: [], effects: [], missiles: [],
  } as unknown as DatFile);
});

afterEach(() => {
  resetItemWireFlags();
  document.body.replaceChildren();
});

describe('bindInventory', () => {
  it('fills a slot from 0x78 (stackable count included) and clears it on 0x79', () => {
    const { client, dispatcher } = makeClient();
    bindInventory(client);

    const set = new OutputPacket();
    set.addU8(0x78);
    set.addU8(10); // ammo slot
    set.addU16(ARROWS_ID);
    set.addU8(38);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));

    const pane = document.querySelector('.inventory-pane')!;
    const ammoCell = [...pane.querySelectorAll('.slot')].find((c) => c.textContent?.includes('#2544'))!;
    expect(ammoCell).toBeDefined();
    expect(ammoCell.querySelector('.count')?.textContent).toBe('38');

    const clear = new OutputPacket();
    clear.addU8(0x79);
    clear.addU8(10);
    dispatcher.dispatch(new InputPacket(clear.toArrayBuffer()));
    expect(pane.textContent).not.toContain('#2544');
  });

  it('shows no number on a vial in the hand', () => {
    const { client, dispatcher } = makeClient();
    bindInventory(client);
    const set = new OutputPacket();
    set.addU8(0x78);
    set.addU8(6); // left hand
    set.addU16(VIAL_ID);
    set.addU8(7);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));
    expect([...document.querySelectorAll('.inventory-pane .count')].map(count => count.textContent).join('')).toBe('');
  });

  it('starts hidden and toggle() shows it', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindInventory(client);

    const set = new OutputPacket();
    set.addU8(0x78); set.addU8(1); set.addU16(ARROWS_ID); set.addU8(1);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));

    const pane = document.querySelector('.inventory-pane') as HTMLElement;
    expect(pane.style.display).toBe('none');
    binding.toggle();
    expect(pane.style.display).toBe('grid');
  });

  it('destroy unregisters handlers and removes the pane', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindInventory(client);
    const set = new OutputPacket();
    set.addU8(0x78); set.addU8(1); set.addU16(ARROWS_ID); set.addU8(1);
    dispatcher.dispatch(new InputPacket(set.toArrayBuffer()));

    binding.destroy();
    expect(document.querySelector('.inventory-pane')).toBeNull();
  });
});

it('reports authoritative equipment replacements and removals until unsubscribed or destroyed', () => {
  const {client,dispatcher} = makeClient();
  const binding = bindInventory(client);
  const counts: (number|undefined)[] = [];
  const off = binding.subscribeItems(() => counts.push(binding.items.get(10)?.count));
  function equip(wireSlot:number, count:number) {
    const p = new OutputPacket();
    p.addU8(0x78); p.addU8(wireSlot); p.addU16(ARROWS_ID); p.addU8(count);
    dispatcher.dispatch(new InputPacket(p.toArrayBuffer()));
  }
  const clear = new OutputPacket();
  clear.addU8(0x79); clear.addU8(10);
  equip(255,9);
  expect(binding.items.size).toBe(0);
  equip(10,8); equip(10,3);
  expect(binding.items.get(10)).toEqual({id:ARROWS_ID,count:3});
  dispatcher.dispatch(new InputPacket(clear.toArrayBuffer()));
  off(); equip(10,2);
  expect(counts).toEqual([8,3,undefined]);
  binding.destroy();
  expect(binding.items.size).toBe(0);
  equip(10,1);
  expect(binding.items.size).toBe(0);
});
