// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindContainers, type ContainerBindingOptions } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { showActionSheet } from '../lib/actionSheet';
import { ThingCategory, type DatFile } from '../lib/dat';

const BODY = 100, BAG = 200, SWORD = 300, SHIELD = 301;
/** Nothing here lies in piles, so no item has a number behind it. */
const dat = { items: [BODY, BAG, SWORD, SHIELD].map(id => ({ id, category: ThingCategory.Item, attrs: new Map() })) } as unknown as DatFile;
let sent: number[][], dispatcher: PacketDispatcher;

beforeEach(() => { vi.useFakeTimers(); sent = []; setItemWireFlags(dat); });
afterEach(() => { vi.useRealTimers(); resetItemWireFlags(); document.body.replaceChildren(); });

/** Windows 0 and up, each with these things. */
function open(windows: number[], opts: ContainerBindingOptions = {}, items = [SWORD]) {
  const protocol = new GameProtocol();
  dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); },
  } as unknown as GameClient;
  const binding = bindContainers(client, document.body, { isBody: id => id === BODY, ...opts });
  windows.forEach((kind, id) => {
    const out = new OutputPacket();
    out.addU8(0x6e); out.addU8(id); out.addU16(kind); out.addString(kind === BODY ? 'Dead Rat' : 'Bag'); out.addU8(8); out.addU8(0); out.addU8(items.length); for (const item of items) out.addU16(item);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  });
  return binding;
}
const cell = (window: number) => document.querySelector<HTMLElement>(`[data-container-id="${window}"] .cell.filled`)!;
const labels = () => [...document.querySelectorAll('.action-sheet button')].map(button => button.textContent);
const finger = (type: string, el: HTMLElement) => el.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 5, isPrimary: true, bubbles: true, clientX: 10, clientY: 10 }));
/** The server says that the thing in this place of window 0 is gone. */
const gone = (slot: number) => { const out = new OutputPacket(); out.addU8(0x72); out.addU8(0); out.addU8(slot); dispatcher.dispatch(new InputPacket(out.toArrayBuffer())); };
const cells = () => [...document.querySelectorAll<HTMLElement>('.container-pane .cell.filled')];
const lift = (el: HTMLElement) => { finger('pointerup', el); el.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })); };
const taken = [[0x78, 0xff, 0xff, 0x40, 0, 0, SWORD & 255, SWORD >> 8, 0, 0xff, 0xff, 3, 0, 0, 1]];

it('takes from a body with one tap, and opens the menu in a bag', () => {
  open([BODY, BAG]);
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual(taken);
  expect(labels()).toEqual([]);
  finger('pointerdown', cell(1)); lift(cell(1));
  expect(sent).toEqual(taken);
  expect(labels()).toContain('To backpack');
});

it('opens the menu of a thing in a body when the finger stays, and takes nothing', () => {
  open([BODY, BAG]);
  finger('pointerdown', cell(0));
  vi.advanceTimersByTime(500);
  expect(labels()).toEqual(['Use', 'Loot', 'Move to Bag', 'Look', 'Cancel']);
  lift(cell(0));
  expect(sent).toEqual([]);
  // The next tap takes again.
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual(taken);
});

it('opens it where a phone asks for the menu by itself', () => {
  open([BODY]);
  const asked = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  cell(0).dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  expect(labels()).toContain('Loot');
  expect(sent).toEqual([]);
});

/** Both buttons: the second one goes down while the first is held. */
const mouse = (el: HTMLElement, button: 0 | 2, keys: MouseEventInit = {}, both = false) => {
  const at = { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...keys }, bit = button ? 2 : 1;
  el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', button, buttons: bit }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...at, button, buttons: bit }));
  if (button) el.dispatchEvent(new MouseEvent('contextmenu', { ...at, button }));
  if (both) {
    el.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 2 - button, buttons: 3 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 2 - button, buttons: bit }));
  }
  el.dispatchEvent(new MouseEvent('mouseup', { ...at, button, buttons: 0 }));
  if (!button) el.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
};
const kinds = () => sent.map(packet => packet[0]);
const USE = 0x82, LOOK = 0x8c, MOVE = 0x78;

it('uses with the right button, looks with Shift or both buttons, and takes with a left click from a body', () => {
  open([BODY]);
  mouse(cell(0), 2);
  mouse(cell(0), 0, { shiftKey: true });
  mouse(cell(0), 2, { shiftKey: true });
  mouse(cell(0), 0, {}, true);
  mouse(cell(0), 2, {}, true);
  expect(kinds()).toEqual([USE, LOOK, LOOK, LOOK, LOOK]);
  expect(labels()).toEqual([]);
  mouse(cell(0), 0);
  expect(kinds()).toEqual([USE, LOOK, LOOK, LOOK, LOOK, MOVE]);
});

it('does nothing with a plain left click in a bag, and opens the menu with Ctrl or Cmd', () => {
  open([BAG]);
  mouse(cell(0), 0);
  expect(labels()).toEqual([]);
  for (const [button, keys] of [[0, { ctrlKey: true }], [2, { metaKey: true }]] as const) {
    mouse(cell(0), button, keys);
    expect(labels()).toContain('To backpack');
    document.querySelector<HTMLElement>('.action-sheet .cancel')!.click();
  }
  expect(sent).toEqual([]);
});

it('asks for a target with the right button, and opens a bag in its window', () => {
  const armUseWith = vi.fn();
  open([BAG], { armUseWith, needsTarget: id => id === SWORD, isContainer: id => id === BAG }, [SWORD, BAG]);
  mouse(cells()[0], 2);
  expect(armUseWith).toHaveBeenCalledOnce();
  expect(sent).toEqual([]);
  mouse(cells()[1], 2);
  expect(sent.map(packet => [packet[0], packet[packet.length - 1]])).toEqual([[USE, 0]]);
});

it('sends a dragged thing only after the answer to what was taken before, from where it is then', () => {
  const binding = open([BODY], {}, [SWORD, SHIELD]);
  const shield = binding.manager.get(0)!.items[1], send = vi.fn(() => true);
  cells()[0].click();
  expect(binding.move(shield, send)).toBe(true);
  expect(binding.move(shield, send)).toBe(true); // Twice is once.
  expect(send).not.toHaveBeenCalled();
  gone(0);
  expect(send.mock.calls).toEqual([[{ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: SHIELD, stackPos: 0 }]]);
});

it('drops what waits when the body closes, and goes on after one that cannot go any more', () => {
  const binding = open([BODY], {}, [SWORD, SHIELD]), [sword, shield] = binding.manager.get(0)!.items;
  const never = vi.fn(() => false), then = vi.fn(() => true);
  binding.move(sword, never);
  binding.move(shield, then);
  expect([never.mock.calls.length, then.mock.calls.length]).toEqual([1, 1]);
  const late = vi.fn(() => true);
  binding.move(sword, late);
  binding.manager.close(0);
  vi.runOnlyPendingTimers();
  expect(late).not.toHaveBeenCalled();
  expect(binding.move(sword, late)).toBe(false);
});

it('moves nothing out of or into a window that is about to show another bag', () => {
  const binding = open([BAG], { isContainer: id => id === BAG }, [BAG, SWORD]);
  const sword = binding.manager.get(0)!.items[1], send = vi.fn(() => true), place = binding.hold({ x: 0xffff, y: 0x40, z: 5 });
  mouse(cell(0), 2); // Opens the bag inside, in the same window.
  expect(binding.move(sword, send)).toBe(false);
  expect(place()).toBeNull();
  binding.refused(); // It stays what it was.
  expect(place()).not.toBeNull();
  expect(binding.move(sword, send)).toBe(true);
});

it('moves with the menu in turn with everything else', () => {
  const binding = open([BAG], {}, [SWORD, SHIELD]), [sword] = binding.manager.get(0)!.items, first = vi.fn(() => true);
  binding.move(sword, first);
  mouse(cells()[1], 0, { ctrlKey: true });
  [...document.querySelectorAll('button')].find(button => button.textContent === 'To backpack')!.click();
  expect(sent).toEqual([]);
  gone(0);
  expect(sent).toEqual([[0x78, 0xff, 0xff, 0x40, 0, 0, SHIELD & 255, SHIELD >> 8, 0, 0xff, 0xff, 3, 0, 0, 1]]);
});

it('moves what is worn in turn too, and not twice', () => {
  const ring = { id: SWORD }, worn = new Map([[9, ring]]), binding = open([BAG], { worn: () => worn }, [SHIELD]), send = vi.fn(() => true), then = vi.fn(() => true);
  binding.move(ring, send);
  binding.move(ring, send);
  binding.move(binding.manager.get(0)!.items[0], then);
  expect(send.mock.calls).toEqual([[{ position: { x: 0xffff, y: 9, z: 0 }, thingId: SWORD, stackPos: 9 }]]);
  expect(then).not.toHaveBeenCalled();
  worn.clear();
  binding.followMoves();
  expect(then).toHaveBeenCalledOnce();
});

it('goes on when a packet did not leave, and never twice with the same thing', () => {
  const binding = open([BAG], {}, [SWORD, SHIELD]), [sword, shield] = binding.manager.get(0)!.items;
  const lost = vi.fn(() => { throw new Error('closed'); }), then = vi.fn(() => true);
  expect(binding.move(sword, lost)).toBe(true);
  expect(binding.move(shield, then)).toBe(true);
  expect(binding.move(shield, then)).toBe(true);
  expect(then).toHaveBeenCalledOnce();
  expect(binding.move({ id: SWORD }, then)).toBe(false); // Lies nowhere.
});

it('holds a place for a dropped thing: the same bag, and what lay there', () => {
  const binding = open([BAG, BAG], {}, [SWORD, SHIELD]), slot = (z: number) => ({ x: 0xffff, y: 0x40, z });
  const onShield = binding.hold(slot(1)), empty = binding.hold(slot(5)), hand = { x: 0xffff, y: 6, z: 0 };
  expect(binding.hold(hand)()).toEqual(hand);
  gone(0);
  expect(onShield()).toEqual(slot(0));
  expect(empty()).toEqual(slot(255));
  gone(0);
  expect(onShield()).toBeNull();
  // Another bag under the same number is not the one it was dropped on.
  binding.manager.open({ containerId: 0, containerItemId: BAG, name: 'Other', capacity: 8, hasParent: false, items: [] });
  expect(empty()).toBeNull();
});

it('counts a drag as no press at all, also one that comes back', () => {
  open([BODY]);
  const back = cell(0), here = { bubbles: true, button: 0, buttons: 1, shiftKey: true, clientX: 10, clientY: 10, pointerType: 'mouse' };
  back.dispatchEvent(new PointerEvent('pointerdown', here));
  window.dispatchEvent(new PointerEvent('pointermove', { ...here, clientX: 40 }));
  back.dispatchEvent(new MouseEvent('mouseup', { ...here, buttons: 0 }));
  expect(sent).toEqual([]);
});

it('takes nothing when both buttons went down and the left one came up first', () => {
  open([BODY]);
  const el = cell(0), at = { bubbles: true, cancelable: true, clientX: 10, clientY: 10 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', button: 0, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 0, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 2, buttons: 3 }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0, buttons: 2 }));
  el.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 2, buttons: 0 }));
  expect(kinds()).toEqual([LOOK]);
});

it('counts a drag of the right button as no press', () => {
  open([BODY]);
  const el = cell(0), at = { bubbles: true, button: 2, clientX: 10, clientY: 10 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse' }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...at, clientX: 30 }));
  expect(sent).toEqual([]);
});

it('does nothing when the bag was drawn again under the finger', () => {
  open([BODY]);
  finger('pointerdown', cell(0));
  document.querySelector('.container-pane')!.replaceChildren();
  vi.advanceTimersByTime(500);
  expect(labels()).toEqual([]);
});

it('keeps the menu where the files do not know what a body is', () => {
  open([BODY], { isBody: () => null });
  cell(0).click();
  expect(labels()).toContain('Loot');
  expect(document.querySelector('.container-pane .note')).toBeNull();
});

it('gives the tapped thing to the player chosen for a trade first', () => {
  const offerItem = vi.fn(() => true);
  open([BODY], { offerItem });
  cell(0).click();
  expect(offerItem).toHaveBeenCalledOnce();
  expect(sent).toEqual([]);
});

it('says how in the window of a body, and lists the bags a thing can go to', () => {
  const binding = open([BODY, BAG]);
  expect([...document.querySelectorAll('.container-pane .note')].map(note => note.textContent)).toEqual([expect.stringMatching(/to take/)]);
  expect(binding.bags()).toEqual([{ id: 1, name: 'Bag', here: false, open: expect.any(Function) }]);
  expect(binding.bags(1)[0].here).toBe(true);
});

it('numbers bags of the same name, on their windows and in the menu, and knows when a window became another bag', () => {
  const binding = open([BAG, BAG, BODY]);
  expect([...document.querySelectorAll('.container-pane .name')].map(name => name.textContent)).toEqual(['Bag 1', 'Bag 2', 'Dead Rat']);
  const [first, second] = binding.bags();
  expect([first.name, second.name]).toEqual(['Bag 1', 'Bag 2']);
  binding.manager.open({ containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 8, hasParent: false, items: [] });
  expect([first.open(), second.open()]).toEqual([true, false]);
});

describe('several things tapped one after the other', () => {
  /** Which thing from which place, for every move sent. */
  const moves = () => sent.map(packet => [packet[6] | packet[7] << 8, packet[8]]);

  it('go one by one, each from the place where it then lies', () => {
    open([BODY], {}, [SWORD, SHIELD, SHIELD]);
    const [sword, shield, other] = cells();
    sword.click(); shield.click(); other.click(); shield.click();
    expect(moves()).toEqual([[SWORD, 0]]);
    gone(0);
    expect(moves()).toEqual([[SWORD, 0], [SHIELD, 0]]);
    gone(0);
    expect(moves()).toEqual([[SWORD, 0], [SHIELD, 0], [SHIELD, 0]]);
    gone(0);
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(3);
  });

  it('stop when the server refuses one or says nothing, and a new tap goes at once', () => {
    const binding = open([BODY], {}, [SWORD, SHIELD, SHIELD]);
    const tapAll = () => { for (const one of cells()) one.click(); };
    tapAll();
    binding.refused();
    vi.advanceTimersByTime(10_000);
    expect(moves()).toEqual([[SWORD, 0]]);
    cells()[2].click();
    expect(moves()).toEqual([[SWORD, 0], [SHIELD, 2]]);
    tapAll();
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(2);
    cells()[0].click();
    expect(moves()[2]).toEqual([SWORD, 0]);
  });

  it('are forgotten as soon as the body is closed, before the server answers', () => {
    const binding = open([BODY], {}, [SWORD, SHIELD]);
    const [bag] = binding.bags(0);
    for (const one of cells()) one.click();
    expect(bag.open()).toBe(true);
    binding.manager.markClosing(0);
    expect(bag.open()).toBe(false);
    gone(0);
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(1);
  });
});

it('does not take the worn quiver for the backpack', () => {
  const binding = open([], { isQuiver: id => id === BAG });
  for (const kind of [BAG, BODY]) {
    const id = binding.manager.nextFreeId(false, true)!;
    binding.manager.open({ containerId: id, containerItemId: kind, name: 'Worn', capacity: 8, hasParent: false, items: [] });
  }
  expect(binding.bags().map(bag => bag.id)).toEqual([0]);
});

it('chooses a number between one and the most there is', () => {
  const changed = vi.fn();
  showActionSheet({ actions: [], amount: { value: 2, max: 3, changed } });
  const [less, more] = document.querySelectorAll<HTMLElement>('.action-sheet .amount button');
  more.click(); more.click();
  expect(changed).toHaveBeenLastCalledWith(3);
  less.click(); less.click(); less.click();
  expect(changed).toHaveBeenLastCalledWith(1);
  expect(document.querySelector('.amount output')!.textContent).toBe('1');
});
