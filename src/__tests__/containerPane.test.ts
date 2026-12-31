// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitGridRows } from '../lib/ui/gamePanel';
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

  it('shows only what lies on a field, even in the quiver window, with a place to drop onto', () => {
    const { client, dispatcher } = makeClient(new GameProtocol860());
    const { manager, bags, hold } = bindContainers(client, document.body);
    expect(manager.askKept(BAG_ID)).toBe(15);
    dispatcher.dispatch(openFrame(15, 'Browse Field', [{ id: BAG_ID }], { capacity: 30 }));
    expect(manager.kept).toBeUndefined();
    expect(manager.shown[0]).toMatchObject({ id: 15, field: true, name: 'On the ground', capacity: 30, fromWornSlot: false });
    expect(pane().querySelector('.name')?.textContent).toBe('On the ground');
    expect(pane().querySelectorAll('.cell')).toHaveLength(1);
    expect(bags()).toEqual([]);
    const drop = hold({ x: 0xffff, y: 79, z: 0 });
    expect(drop()).toEqual({ x: 0xffff, y: 79, z: 255 });
    manager.removeItem(15, 0);
    expect(pane().querySelectorAll('.cell')).toHaveLength(1);
    expect(pane().querySelector('.filled')).toBeNull();
    expect(drop()?.z).toBe(255);
    manager.addItem(15, { id: BAG_ID });
    manager.addItem(15, { id: BAG_ID });
    expect(pane().querySelectorAll('.cell')).toHaveLength(2);
    dispatcher.dispatch(openFrame(15, 'Browse field', [], { capacity: 30 }));
    expect(drop()).toBeNull();
    expect(pane().querySelectorAll('.cell')).toHaveLength(30);
  });

  it('does not recognise a field by its name on a server without the request', () => {
    const { client, dispatcher } = makeClient();
    bindContainers(client, document.body);
    dispatcher.dispatch(openFrame(7, 'Browse Field', [], { capacity: 30 }));
    expect(pane().querySelectorAll('.cell')).toHaveLength(30);
  });

  it('fits whole rows with their gaps, measuring again when more room appears', () => {
    const grid = document.createElement('div'), cell = grid.appendChild(document.createElement('div'));
    vi.stubGlobal('getComputedStyle', () => ({ rowGap: '4px' })); // Unknown to the test's own page.
    let height = 145;
    Object.defineProperties(grid, { scrollHeight: { value: 396 }, clientHeight: { get: () => height } });
    grid.getBoundingClientRect = () => ({ height }) as DOMRect;
    cell.getBoundingClientRect = () => ({ height: 46 }) as DOMRect;
    fitGridRows(grid);
    expect(grid.style.maxHeight).toBe('96px');
    height = 146;
    fitGridRows(grid);
    expect(grid.style.maxHeight).toBe('146px');
    height = 396;
    fitGridRows(grid);
    expect(grid.style.maxHeight).toBe('');
    vi.unstubAllGlobals();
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
