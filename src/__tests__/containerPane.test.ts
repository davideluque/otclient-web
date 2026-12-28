// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as GameProtocol860 } from '../lib/net/8.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { setItemWireFlags, resetItemWireFlags } from '../lib/net/common/itemFlags';
import { ThingCategory, DatAttr } from '../lib/dat';
import type { DatFile } from '../lib/dat';
import type { GameClient } from '../lib/net/common/GameClient';

const STACKABLE_ID = 3031; // 0x0BD7
const BAG_ID = 2853;
const VIAL_ID = 2874;

beforeEach(() => {
  const frameGroup = {
    width: 1, height: 1, exactSize: 32, layers: 1,
    numPatternX: 1, numPatternY: 1, numPatternZ: 1,
    animationPhases: 1, spriteIds: [1],
  };
  setItemWireFlags({
    signature: 0, itemCount: STACKABLE_ID, creatureCount: 0, effectCount: 0, missileCount: 0,
    items: [
      { id: BAG_ID, category: ThingCategory.Item, attrs: new Map(), frameGroup },
      { id: STACKABLE_ID, category: ThingCategory.Item, attrs: new Map([[DatAttr.Stackable, true]]), frameGroup },
      { id: VIAL_ID, category: ThingCategory.Item, attrs: new Map([[DatAttr.FluidContainer, true]]), frameGroup },
    ],
    creatures: [], effects: [], missiles: [],
  } as unknown as DatFile);
});

afterEach(() => {
  resetItemWireFlags();
  document.body.replaceChildren();
});

function makeClient(protocol: GameProtocol | GameProtocol860 = new GameProtocol()) {
  const dispatcher = new PacketDispatcher();
  const sent: number[][] = [];
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
    send: (p: { toUint8Array(): Uint8Array }) => sent.push([...p.toUint8Array()]),
  } as unknown as GameClient;
  return { client, dispatcher, sent };
}

function openFrame(
  cid: number,
  name: string,
  items: Array<{ id: number; count?: number }>,
  { capacity = 8, hasParent = false } = {},
): InputPacket {
  const out = new OutputPacket();
  out.addU8(0x6e);
  out.addU8(cid);
  out.addU16(BAG_ID);
  out.addString(name);
  out.addU8(capacity);
  out.addU8(hasParent ? 1 : 0);
  out.addU8(items.length);
  for (const item of items) {
    out.addU16(item.id);
    if (item.count !== undefined) out.addU8(item.count);
  }
  return new InputPacket(out.toArrayBuffer());
}

const pane = () => document.querySelector('.container-pane') as HTMLElement;
const headButton = (win: Element, text: string) =>
  [...win.querySelectorAll<HTMLButtonElement>('.head button')].find((b) => b.textContent === text);

it('shows the things of only one bag when there is no room for all: the one opened last, or the one whose title was tapped', () => {
  const { client, dispatcher } = makeClient();
  const binding = bindContainers(client, document.body);
  let needed = 100;
  Object.defineProperty(pane(), 'clientHeight', { get: () => 200 });
  Object.defineProperty(pane(), 'scrollHeight', { get: () => needed });
  const front = () => [...document.querySelectorAll('.container-pane .window')].map(win => win.classList.contains('front'));
  dispatcher.dispatch(openFrame(0, 'backpack', []));
  dispatcher.dispatch(openFrame(1, 'depot box', []));
  expect([pane().classList.contains('one-open'), front()]).toEqual([false, [false, true]]);
  needed = 300;
  dispatcher.dispatch(openFrame(2, 'bag', []));
  expect([pane().classList.contains('one-open'), front()]).toEqual([true, [false, false, true]]);
  document.querySelector<HTMLElement>('.container-pane .name')!.click();
  expect(front()).toEqual([true, false, false]);
  dispatcher.dispatch(openFrame(1, 'depot box', [])); // Its content changes: that is no other choice.
  expect(front()).toEqual([true, false, false]);
  binding.destroy();
});

describe('bindContainers with a pane', () => {
  it('renders a 0x6E frame: window with name, filled cells, count badge, empty padding', () => {
    const { client, dispatcher } = makeClient();
    bindContainers(client, document.body);
    expect(pane().style.display).toBe('none');

    dispatcher.dispatch(openFrame(3, 'Dead Rat', [{ id: BAG_ID }, { id: STACKABLE_ID, count: 12 }]));

    expect(pane().style.display).toBe('');
    const win = pane().querySelector('.window')!;
    expect(win.querySelector('.name')?.textContent).toBe('Dead Rat');
    const cells = win.querySelectorAll('.cell');
    expect(cells).toHaveLength(8); // capacity pads with dimmed empties
    expect(win.querySelectorAll('.cell.filled')).toHaveLength(2);
    expect(cells[0].textContent).toContain(`#${BAG_ID}`);
    expect(cells[1].querySelector('.count')?.textContent).toBe('12');
  });

  it.each([['7.6', () => new GameProtocol()], ['8.60', () => new GameProtocol860()]])('numbers a pile, and never a fluid or a single thing (%s)', (_, make) => {
    const { client, dispatcher } = makeClient(make());
    const drawn: Array<[number, number | undefined]> = [];
    const { manager } = bindContainers(client, document.body, { renderThumb: (id, count) => { drawn.push([id, count]); return null; } });
    manager.open({ containerId: 3, containerItemId: BAG_ID, name: 'Bag', capacity: 8, hasParent: false, items: [] });
    // Each one goes in front: the last one sent is the first one shown.
    for (const [id, count] of [[STACKABLE_ID, 1], [STACKABLE_ID, 100], [VIAL_ID, 7], [VIAL_ID, 0]]) {
      const out = new OutputPacket();
      out.addU8(0x70);
      out.addU8(3);
      out.addU16(id);
      out.addU8(count);
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    }
    const cells = [...pane().querySelectorAll('.cell.filled')];
    expect(cells.map(cell => cell.querySelector('.count')?.textContent ?? '')).toEqual(['', '', '100', '']);
    expect(drawn.slice(-4), 'the picture still shows what is in the vial').toEqual([[VIAL_ID, 0], [VIAL_ID, 7], [STACKABLE_ID, 100], [STACKABLE_ID, 1]]);
  });

  it('keeps each bag where it was scrolled when something comes in', () => {
    const { client, dispatcher } = makeClient();
    bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(1, 'Backpack', []));
    dispatcher.dispatch(openFrame(2, 'Bag', []));
    pane().querySelectorAll('.grid')[1].scrollTop = 40;
    dispatcher.dispatch(openFrame(1, 'Backpack', [{ id: BAG_ID }]));
    expect([...pane().querySelectorAll('.grid')].map(grid => grid.scrollTop)).toEqual([0, 40]);
  });

  it('✕ sends 0x87 with the window id', () => {
    const { client, dispatcher, sent } = makeClient();
    bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(5, 'Bag', []));

    headButton(pane().querySelector('.window')!, '✕')!.click();
    expect(sent).toEqual([[0x87, 5]]);
  });

  it('⬆ only exists for nested containers and sends 0x88', () => {
    const { client, dispatcher, sent } = makeClient();
    bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(0, 'Backpack', []));
    expect(headButton(pane().querySelector('.window')!, '⬆')).toBeUndefined();

    dispatcher.dispatch(openFrame(0, 'Bag', [], { hasParent: true }));
    headButton(pane().querySelector('.window')!, '⬆')!.click();
    expect(sent).toEqual([[0x88, 0]]);
  });

  it('tapping an item opens the action sheet; Look sends 0x8C at the virtual container-slot position', () => {
    const { client, dispatcher, sent } = makeClient();
    bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(3, 'Bag', [{ id: BAG_ID }, { id: STACKABLE_ID, count: 12 }]));

    pane().querySelectorAll<HTMLButtonElement>('.cell.filled')[1].click();
    expect(sent).toEqual([]); // nothing on the wire until an action is picked
    [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')]
      .find((b) => b.textContent === 'Look')!.click();
    // pos x=0xFFFF, y=0x40|cid (u16le), z=slot, then u16le itemId + slot.
    expect(sent).toEqual([[0x8c, 0xff, 0xff, 0x43, 0x00, 0x01, 0xd7, 0x0b, 0x01]]);
  });

  it('hides when the last window closes and destroy removes the pane', () => {
    const { client, dispatcher } = makeClient();
    const binding = bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(2, 'Bag', []));
    expect(pane().style.display).toBe('');

    const close = new OutputPacket();
    close.addU8(0x6f);
    close.addU8(2);
    dispatcher.dispatch(new InputPacket(close.toArrayBuffer()));
    expect(pane().style.display).toBe('none');

    binding.destroy();
    expect(document.querySelector('.container-pane')).toBeNull();
  });
});
