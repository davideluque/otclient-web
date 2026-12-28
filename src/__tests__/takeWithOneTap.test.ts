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
import { DatAttr, ThingCategory, type DatFile } from '../lib/dat';

const BODY = 100, BAG = 200, SWORD = 300, SHIELD = 301, GOLD = 302, VIAL = 303;
/** Only the last two have a number behind them: how many, and what is in it. */
const NUMBERED = new Map([[GOLD, DatAttr.Stackable], [VIAL, DatAttr.FluidContainer]]);
const dat = { items: [BODY, BAG, SWORD, SHIELD, GOLD, VIAL].map(id =>
  ({ id, category: ThingCategory.Item, attrs: new Map(NUMBERED.has(id) ? [[NUMBERED.get(id), true]] : []) })) } as unknown as DatFile;
let sent: number[][], dispatcher: PacketDispatcher;

beforeEach(() => { vi.useFakeTimers(); sent = []; setItemWireFlags(dat); });
afterEach(() => { vi.useRealTimers(); resetItemWireFlags(); document.body.replaceChildren(); });

/** Windows 0 and up, each with these things; one with a number is written as [id, number]. */
function open(windows: number[], opts: ContainerBindingOptions = {}, items: (number | [number, number])[] = [SWORD]) {
  const protocol = new GameProtocol();
  dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); },
  } as unknown as GameClient;
  const binding = bindContainers(client, document.body, { isBody: id => id === BODY, ...opts });
  windows.forEach((kind, id) => {
    const out = new OutputPacket();
    out.addU8(0x6e); out.addU8(id); out.addU16(kind); out.addString(kind === BODY ? 'Dead Rat' : 'Bag'); out.addU8(8); out.addU8(0); out.addU8(items.length); for (const item of items) { const [id, count] = [item].flat(); out.addU16(id); if (count !== undefined) out.addU8(count); }
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  });
  return binding;
}
const cell = (window: number) => document.querySelector<HTMLElement>(`[data-container-id="${window}"] .cell.filled`)!;
const labels = () => [...document.querySelectorAll('.action-sheet button')].map(button => button.textContent);
const finger = (type: string, el: HTMLElement) => el.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 5, isPrimary: true, bubbles: true, clientX: 10, clientY: 10 }));
/** The server says that the thing in this place of window 0 is gone. */
const gone = (slot: number) => { const out = new OutputPacket(); out.addU8(0x72); out.addU8(0); out.addU8(slot); dispatcher.dispatch(new InputPacket(out.toArrayBuffer())); };
/** The next one goes a moment after the answer. */
const settle = () => vi.advanceTimersByTime(20);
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

it('opens a bag in a bag with one tap, and its menu when the finger stays or a rune waits for its target', () => {
  let aiming = false;
  open([BAG], { isContainer: id => id === BAG, isAiming: () => aiming }, [BAG, SWORD]);
  finger('pointerdown', cell(0));
  vi.advanceTimersByTime(540);
  expect(labels().slice(0, 2)).toEqual(['Open', 'Open in new window']);
  lift(cell(0));
  expect(sent).toEqual([]);
  document.querySelector<HTMLElement>('.action-sheet .cancel')!.click();
  aiming = true;
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual([]);
  expect(labels()).toContain('Open');
  document.querySelector<HTMLElement>('.action-sheet .cancel')!.click();
  aiming = false;
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual([[0x82, 0xff, 0xff, 0x40, 0, 0, BAG & 255, BAG >> 8, 0, 0]]);
  expect(labels()).toEqual([]);
});

it('opens the menu of a thing in a body when the finger stays, and takes nothing', () => {
  open([BODY, BAG]);
  finger('pointerdown', cell(0));
  vi.advanceTimersByTime(540);
  expect(labels()).toEqual(['Use', 'Loot', 'Move to Bag', 'Look', 'Cancel']);
  lift(cell(0));
  expect(sent).toEqual([]);
  // The next tap takes again.
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual(taken);
});

it('opens it where a phone asks for the menu by itself', () => {
  open([BODY]);
  finger('pointerdown', cell(0));
  const asked = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  cell(0).dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  expect(labels()).toContain('Loot');
  expect(sent).toEqual([]);
});

const at = { bubbles: true, cancelable: true, clientX: 10, clientY: 10 };
const mouse = (el: HTMLElement, stays = 0) => {
  el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 }));
  vi.advanceTimersByTime(stays);
  el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse', isPrimary: true, button: 0 }));
  el.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
};

it('takes from a body with a click, however long the button stays down, and opens the menu beside the mouse in a bag', () => {
  open([BODY, BAG]);
  mouse(cell(1));
  expect(labels()).toContain('To backpack');
  expect(document.querySelector('.at-mouse')).not.toBeNull();
  document.querySelector<HTMLElement>('.action-sheet .cancel')!.click();
  expect(sent).toEqual([]);
  mouse(cell(0), 900);
  expect(labels()).toEqual([]);
  expect(sent).toEqual(taken);
});

it('leaves the right button without the menu of the browser, and without an answer', () => {
  open([BODY]);
  const asked = new MouseEvent('contextmenu', { ...at, button: 2 });
  cell(0).dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', isPrimary: true, button: 2, buttons: 2 }));
  vi.advanceTimersByTime(1000);
  cell(0).dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  expect(labels()).toEqual([]);
  expect(sent).toEqual([]);
});

it('takes nothing with a press that began on what lay there before, nor with a finger that slides away', () => {
  open([BODY], {}, [SWORD, SHIELD]);
  finger('pointerdown', cell(0));
  gone(0);
  lift(cell(0)); // The shield has moved up under the finger.
  expect(sent).toEqual([]);
  finger('pointerdown', cell(0));
  cell(0).dispatchEvent(new PointerEvent('pointermove', { ...at, clientY: 40, pointerType: 'touch', pointerId: 5, isPrimary: true }));
  vi.advanceTimersByTime(1000);
  expect(labels()).toEqual([]);
});

it('takes nothing while something waits for a target: the menu opens, as in any bag', () => {
  open([BODY], { isAiming: () => true });
  finger('pointerdown', cell(0)); lift(cell(0));
  expect(sent).toEqual([]);
  expect(labels()).toContain('Loot');
});

it('takes one vial, whatever is in it, and all of a pile; only the pile has a part', () => {
  open([BODY], {}, [[VIAL, 0], [VIAL, 7], [GOLD, 40]]);
  for (const one of cells()) one.click();
  for (let i = 0; i < 2; i++) { gone(0); settle(); }
  expect(sent.map(packet => [packet[6] | packet[7] << 8, packet.at(-1)])).toEqual([[VIAL, 1], [VIAL, 1], [GOLD, 40]]);
  open([BAG], {}, [[VIAL, 7], [GOLD, 40]]);
  const [vial, gold] = [...document.querySelectorAll('.container-pane')].at(-1)!.querySelectorAll<HTMLElement>('.cell.filled');
  vial.click();
  expect(labels()).not.toContain('Only a part…');
  gold.click();
  expect(labels()).toContain('Only a part…');
});

it('sends the next move only after the answer to the one before, from where the thing is then', () => {
  const binding = open([BODY], {}, [SWORD, SHIELD]);
  const shield = binding.manager.get(0)!.items[1], send = vi.fn(() => true);
  cells()[0].click();
  binding.move(shield, send);
  binding.move(shield, send); // Twice is once.
  expect(send).not.toHaveBeenCalled();
  gone(0); settle();
  expect(send.mock.calls).toEqual([[{ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: SHIELD, stackPos: 0 }]]);
});

it('waits for both halves of an answer: what left one bag can push the next thing along in another', () => {
  const binding = open([BODY, BAG], {}, [SWORD, SHIELD]), send = vi.fn(() => true);
  cells()[0].click(); // Goes to the bag in window 1, the open backpack.
  binding.move(binding.manager.get(1)!.items[0], send);
  gone(0);
  expect(send).not.toHaveBeenCalled();
  binding.manager.addItem(1, { id: SWORD });
  settle();
  expect(send.mock.calls).toEqual([[{ position: { x: 0xffff, y: 0x41, z: 1 }, thingId: SWORD, stackPos: 1 }]]);
});

it('drops what waits when the body closes, and goes on after one that cannot go any more', () => {
  const onLost = vi.fn(), binding = open([BODY], { onLost }, [SWORD, SHIELD]), [sword, shield] = binding.manager.get(0)!.items;
  const never = vi.fn(() => false), then = vi.fn(() => true);
  binding.move(sword, never);
  binding.move(shield, then);
  expect([never.mock.calls.length, then.mock.calls.length]).toEqual([1, 1]);
  const late = vi.fn(() => true);
  binding.move(sword, late);
  binding.manager.close(0);
  vi.runOnlyPendingTimers();
  expect(late).not.toHaveBeenCalled();
  expect(onLost).toHaveBeenCalledTimes(2); // For the one that could not go, and for the one that waited.
  binding.move(sword, late);
  expect(late).not.toHaveBeenCalled();
  expect(onLost).toHaveBeenCalledTimes(3);
});

it('moves nothing out of or into a window that is about to show another bag', () => {
  const binding = open([BAG], { isContainer: id => id === BAG }, [BAG, SWORD]);
  const sword = binding.manager.get(0)!.items[1], send = vi.fn(() => true), [bag] = binding.bags();
  cell(0).click(); // Opens in the same window.
  binding.move(sword, send);
  expect([send.mock.calls.length, bag.open()]).toEqual([0, false]);
  binding.refused(); // It stays what it was.
  binding.move(sword, send);
  expect([send.mock.calls.length, bag.open()]).toEqual([1, true]);
});

it('moves with the menu in turn with everything else', () => {
  const binding = open([BAG], {}, [SWORD, SHIELD]), [sword] = binding.manager.get(0)!.items, first = vi.fn(() => true);
  binding.move(sword, first);
  cells()[1].click();
  [...document.querySelectorAll('button')].find(button => button.textContent === 'To backpack')!.click();
  expect(sent).toEqual([]);
  gone(0); settle();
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
  binding.followMoves(); settle();
  expect(then).toHaveBeenCalledOnce();
});

it('goes on when a packet did not leave, and never twice with the same thing', () => {
  const binding = open([BAG], {}, [SWORD, SHIELD]), [sword, shield] = binding.manager.get(0)!.items;
  const lost = vi.fn(() => { throw new Error('closed'); }), then = vi.fn(() => true);
  binding.move(sword, lost);
  binding.move(shield, then);
  binding.move(shield, then);
  binding.move({ id: SWORD }, then); // Lies nowhere.
  expect([lost.mock.calls.length, then.mock.calls.length]).toEqual([1, 1]);
});

it('does nothing when the bag was drawn again under the finger', () => {
  open([BODY]);
  finger('pointerdown', cell(0));
  document.querySelector('.container-pane')!.replaceChildren();
  vi.advanceTimersByTime(540);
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
  expect([...document.querySelectorAll('.container-pane .note')].map(note => note.textContent)).toEqual(['Click to take, right click for more']);
  expect(binding.bags()).toEqual([{ id: 1, name: 'Bag', here: false, open: expect.any(Function) }]);
  expect(binding.bags(1)[0].here).toBe(true);
  expect(binding.bags(0).some(bag => bag.here)).toBe(false); // Nobody makes a new pile in a dead body.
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
    gone(0); settle();
    expect(moves()).toEqual([[SWORD, 0], [SHIELD, 0]]);
    gone(0); settle();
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
    const binding = open([BODY, BAG], {}, [SWORD, SHIELD]);
    const [bag] = binding.bags();
    for (const one of cells().slice(0, 2)) one.click();
    expect(bag.open()).toBe(true);
    binding.manager.markClosing(0);
    binding.manager.markClosing(1);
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
