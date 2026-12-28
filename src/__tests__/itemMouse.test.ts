// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindContainers, type ContainerBindingOptions } from '../lib/jamera/containerBinding';
import { bindInventory } from '../lib/jamera/inventoryBinding';
import { saveDeviceSetting } from '../lib/deviceSettings';
import { DatAttr, ThingCategory, type DatFile } from '../lib/dat';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';

const BODY = 100, BAG = 200, SWORD = 300, RUNE = 301, FOOD = 302, BOOK = 303, STONE = 304, GOLD = 3031, PLATINUM = 3035;
const PILES = [GOLD, PLATINUM], HAND = 6, BACKPACK = 3;

beforeEach(() => {
  vi.useFakeTimers();
  setItemWireFlags({ items: [BODY, BAG, SWORD, RUNE, FOOD, BOOK, STONE, ...PILES].map(id =>
    ({ id, category: ThingCategory.Item, attrs: new Map(PILES.includes(id) ? [[DatAttr.Stackable, true]] : []) })) } as unknown as DatFile);
});
afterEach(() => { vi.useRealTimers(); resetItemWireFlags(); saveDeviceSetting('classicControls', false); document.body.replaceChildren(); });

/** A window 1 with one thing in it, `kind` of window, and the same thing in the hand; the worn backpack too. */
function setup(id: number, { count, kind = BAG, version = '760', ...over }: { count?: number; kind?: number; version?: string } & ContainerBindingOptions = {}) {
  const protocol = resolveProtocolProfile(version).createGameProtocol(), dispatcher = new PacketDispatcher(), sent: number[][] = [];
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); } } as unknown as GameClient;
  const armUseWith = vi.fn(), cancelAim = vi.fn();
  const opts: ContainerBindingOptions = {
    isContainer: item => item === BAG, needsTarget: item => item === RUNE, wornIn: item => item === SWORD ? HAND : null, nameOf: () => null,
    useVerb: item => item === FOOD ? 'Eat' : item === BOOK ? 'Read' : null, armUseWith, cancelAim, isBody: item => item === BODY, ...over,
  };
  const wear = (slot: number, item: number) => {
    const out = new OutputPacket();
    out.addU8(0x78); out.addU8(slot); out.addU16(item); if (PILES.includes(item)) out.addU8(count ?? 1);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };
  const inventory = bindInventory(client, document.body, { ...opts, nextContainerId: () => 7, use: (item, run) => containers.use(item, run), move: (item, run) => containers.move(item, run) });
  const containers = bindContainers(client, document.body, { ...opts, worn: () => inventory.items });
  containers.manager.open({ containerId: 1, containerItemId: kind, name: 'Bag', capacity: 8, hasParent: false, items: [{ id, count }] });
  wear(BACKPACK, BAG); wear(HAND, id);
  return { sent, armUseWith, cancelAim, wear, manager: containers.manager };
}
const slot = (number: number) => document.querySelectorAll<HTMLElement>('.inventory-pane .slot')[[...'123456789'].indexOf(String(number))];
const PLACES = {
  'in a bag': { cell: () => document.querySelector<HTMLElement>('[data-container-id="1"] .cell.filled')!, at: [0xff, 0xff, 0x41, 0, 0], stack: 0, opens: 1 },
  'on the player': { cell: () => slot(HAND), at: [0xff, 0xff, HAND, 0, 0], stack: HAND, opens: 7 },
};
const inBag = PLACES['in a bag'].cell;
const labels = () => [...document.querySelectorAll('.action-sheet button')].map(button => button.textContent);
const closeMenu = () => document.querySelector<HTMLElement>('.action-sheet .cancel')?.click();

type Keys = Pick<MouseEventInit, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;
interface How extends Keys { both?: boolean; stays?: number; moves?: number; between?: () => void }
/** The events of a browser, the second button inside the first one. What is drawn at the end hears the release. */
function click(cell: () => HTMLElement, button: 0 | 2, { both, stays = 0, moves = 0, between, ...keys }: How = {}) {
  const at = { bubbles: true, cancelable: true, clientX: 10, clientY: 10, detail: 1, ...keys }, other = button ? 0 : 2, bit = button || 1;
  const pointer = { ...at, pointerType: 'mouse', isPrimary: true };
  const began = cell();
  began.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, button, buttons: bit }));
  began.dispatchEvent(new MouseEvent('mousedown', { ...at, button, buttons: bit }));
  if (both) began.dispatchEvent(new MouseEvent('mousedown', { ...at, button: other, buttons: 3 }));
  vi.advanceTimersByTime(stays);
  between?.();
  const end = { ...at, clientX: 10 + moves }, ended = cell();
  if (moves) window.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: 10 + moves, buttons: bit }));
  if (both) ended.dispatchEvent(new MouseEvent('mouseup', { ...end, button: other, buttons: bit }));
  ended.dispatchEvent(new MouseEvent('mouseup', { ...end, button, buttons: 0 }));
  if ((!button || both) && began === ended) ended.dispatchEvent(new MouseEvent('click', { ...end, button: 0 }));
}

/** The two ways of the mouse (mouseRules.ts): `uses` is the button that uses a thing at once. */
const WAYS = [['today', 0], ['classic', 2]] as const;

describe.each(WAYS)('%s', (way, uses) => describe.each(['760', '860', '860-canary'])('the mouse on a thing, %s', version => {
  beforeEach(() => saveDeviceSetting('classicControls', way === 'classic'));
  describe.each(Object.entries(PLACES))('%s', (_, { cell, at, stack, opens }) => {
    const use = (id: number, index: number) => [0x82, ...at, id & 255, id >> 8, stack, index];

    it('one click uses it at once: opens, eats and reads', () => {
      for (const [id, index] of [[BAG, opens], [FOOD, 0], [BOOK, 0]]) {
        const { sent } = setup(id, { version });
        click(cell, uses);
        expect(sent).toEqual([use(id, index)]);
        expect(labels()).toEqual([]);
        document.body.replaceChildren();
      }
    });

    it('one click aims what needs a target, also a potion known by name', () => {
      const { sent, armUseWith } = setup(RUNE, { version, nameOf: () => 'health potion', useOnSelf: () => { throw new Error('not asked'); } });
      click(cell, uses);
      expect(armUseWith).toHaveBeenCalledExactlyOnceWith({ position: { x: 0xffff, y: at[2], z: 0 }, thingId: RUNE, stackPos: stack });
      expect(sent).toEqual([]);
    });

    it('either button opens the menu beside the mouse where a use is not certain', () => {
      for (const id of [SWORD, STONE]) for (const button of [0, 2] as const) {
        const { sent } = setup(id, { version });
        click(cell, button);
        expect(labels()).toContain('Look (Shift)');
        expect(document.querySelector('.at-mouse')).not.toBeNull();
        expect(sent).toEqual([]);
        document.body.replaceChildren();
      }
    });

    it('Shift with either button and both buttons look, however long they stay down', () => {
      const { sent } = setup(FOOD, { version }), look = [0x8c, ...at, FOOD & 255, FOOD >> 8, stack];
      for (const stays of [0, 1000]) for (const button of [0, 2] as const) for (const how of [{ shiftKey: true }, { both: true }]) {
        click(cell, button, { ...how, stays });
        expect(sent.splice(0), JSON.stringify({ stays, button, how })).toEqual([look]);
        expect(labels()).toEqual([]);
      }
    });

    it('Ctrl or Cmd opens the menu of what is no bag, and Alt does nothing', () => {
      const { sent, armUseWith } = setup(FOOD, { version });
      for (const stays of [0, 1000]) for (const button of [0, 2] as const) {
        for (const keys of [{ ctrlKey: true }, { metaKey: true }]) {
          click(cell, button, { ...keys, stays });
          expect(document.querySelectorAll('.at-mouse')).toHaveLength(1);
          expect(labels()[0]).toBe('Eat');
          closeMenu();
        }
        click(cell, button, { altKey: true, stays });
        expect(labels()).toEqual([]);
      }
      expect(sent).toEqual([]);
      expect(armUseWith).not.toHaveBeenCalled();
    });

    it('the other button opens the menu, which names the keys', () => {
      const { sent } = setup(BAG, { version }), other = uses ? 0 : 2, key = way === 'today' ? ' (Ctrl)' : '';
      click(cell, other);
      expect(labels()[0]).toBe('Open');
      expect(labels()).toContain('Look (Shift)');
      expect(labels().filter(label => label?.startsWith('Open in new window'))).toEqual(cell === inBag ? ['Open in new window' + key] : []);
      expect(sent).toEqual([]);
    });

    it('a torch is lit and put out like anything else that has a use', () => {
      const { sent } = setup(STONE, { version, isLight: id => id === STONE });
      click(cell, uses);
      expect(sent).toEqual([use(STONE, 0)]);
    });

    it('changes 100 gold where the server can, and only the menu fills a backpack', () => {
      for (const [id, count] of [[GOLD, 100], [GOLD, 5], [PLATINUM, 5]]) {
        const { sent } = setup(id, { count, version });
        click(cell, uses);
        const changes = version === '860-canary' && count === 100, [low, high] = [id & 255, id >> 8];
        expect(sent).toEqual(changes ? [[0x83, ...at, low, high, stack, ...at, low, high, stack]] : []);
        expect(labels().includes('Look (Shift)')).toBe(!changes);
        document.body.replaceChildren();
      }
    });
  });
}));

it.each(['ctrlKey', 'metaKey'] as const)('a bag in a bag opens in a window of its own with %s, and in the same one without', key => {
  const { sent } = setup(BAG), open = (index: number) => [0x82, 0xff, 0xff, 0x41, 0, 0, BAG, 0, 0, index];
  click(inBag, 0, { [key]: true });
  expect(sent.splice(0)).toEqual([open(0)]); // The first free number; the bag it lies in is 1.
  click(inBag, 0);
  expect(sent).toEqual([open(1)]);
  expect(labels()).toEqual([]);
});

it.each(WAYS)('takes from a dead body with the left button only, %s', (way, uses) => {
  saveDeviceSetting('classicControls', way === 'classic');
  const { sent } = setup(FOOD, { kind: BODY });
  click(inBag, 0, { shiftKey: true });
  click(inBag, 0, { both: true });
  click(inBag, 2);
  click(inBag, 0, { altKey: true });
  expect(sent.splice(0).map(packet => packet[0])).toEqual(uses ? [0x8c, 0x8c, 0x82] : [0x8c, 0x8c]);
  closeMenu();
  for (const keys of [{ shiftKey: true }, { altKey: true }]) click(inBag, 0, { ...keys, moves: 6 }); // Too shaky for a look, and never a take.
  expect(sent).toEqual([]);
  click(inBag, 0);
  vi.advanceTimersByTime(500); // The use may still change something.
  expect(sent.map(packet => packet[0])).toEqual([0x78]);
});

it('opens the worn backpack with either button, and its menu with Ctrl: classic', () => {
  saveDeviceSetting('classicControls', true);
  const { sent } = setup(FOOD), open = [0x82, 0xff, 0xff, BACKPACK, 0, 0, BAG, 0, BACKPACK, 7];
  click(() => slot(BACKPACK), 0);
  click(() => slot(BACKPACK), 2);
  expect(sent).toEqual([open, open]);
  click(() => slot(BACKPACK), 0, { ctrlKey: true });
  expect(labels()).toEqual(['Open', 'Look (Shift)', 'Cancel']); // It does not go into itself.
});

it('opens the worn backpack with the left button, and its menu with the right one: today', () => {
  const { sent } = setup(FOOD);
  click(() => slot(BACKPACK), 0);
  expect(sent).toHaveLength(1);
  click(() => slot(BACKPACK), 2);
  expect(labels()).toEqual(['Open', 'Look (Shift)', 'Cancel']);
  expect(sent).toHaveLength(1);
});

it.each(WAYS)('holding the left button opens no menu, %s', (way, uses) => {
  saveDeviceSetting('classicControls', way === 'classic');
  const { sent } = setup(FOOD, { kind: BODY });
  inBag().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: 10, clientY: 10 }));
  vi.advanceTimersByTime(3000);
  expect(labels()).toEqual([]);
  // What the hold was for has a click of its own in both ways.
  click(inBag, uses ? 0 : 2, uses ? { ctrlKey: true } : {});
  expect(labels()).toContain('Look (Shift)');
  expect(sent).toEqual([]);
});

it('does nothing when something else lies there at the end, or the mouse went away', () => {
  for (const button of [0, 2] as const) for (const kind of [BAG, BODY]) {
    const { sent, manager, wear } = setup(FOOD, { kind });
    click(inBag, button, { between: () => manager.addItem(1, { id: BOOK }) });
    click(() => slot(HAND), button, { between: () => wear(HAND, BOOK) });
    if (button) click(inBag, button, { moves: 30 });
    expect(sent).toEqual([]);
    expect(labels()).toEqual([]);
    document.body.replaceChildren();
  }
});

it.each(Object.entries(PLACES))('what waits for a target comes first, %s', (_, { cell }) => {
  const { sent, cancelAim, armUseWith } = setup(FOOD, { isAiming: () => true, kind: BODY });
  click(cell, 2);
  click(cell, 0, { both: true });
  click(cell, 2, { both: true });
  expect(cancelAim).toHaveBeenCalledTimes(3);
  expect(labels()).toEqual([]);
  // The left button is not for the thing itself: the menu, as with a plain click.
  click(cell, 0, { shiftKey: true });
  expect(labels()).toContain('Look (Shift)');
  expect(cancelAim).toHaveBeenCalledTimes(3);
  expect(sent).toEqual([]);
  expect(armUseWith).not.toHaveBeenCalled();
});

it.each(Object.entries(PLACES))('a partner chosen first gets the thing with the left button, %s', (_, { cell }) => {
  const offerItem = vi.fn(() => true), { sent, cancelAim } = setup(FOOD, { isAiming: () => true, offerItem, kind: BODY });
  click(cell, 0);
  click(cell, 0, { ctrlKey: true });
  expect(offerItem).toHaveBeenCalledTimes(2);
  click(cell, 2);
  expect(offerItem).toHaveBeenCalledTimes(2);
  expect(cancelAim).toHaveBeenCalledOnce();
  expect(sent).toEqual([]);
  expect(labels()).toEqual([]);
});

it.each(Object.entries(PLACES))('needs one button on a TV: a click is a tap, and holding it opens the menu, %s', (_, { cell }) => {
  const { sent } = setup(FOOD, { oneButton: true });
  click(cell, 2);
  expect(labels()).toEqual([]);
  click(cell, 0);
  expect(labels()[0]).toBe('Eat');
  closeMenu();
  click(cell, 0, { stays: 600 });
  expect(labels()[0]).toBe('Eat');
  expect(sent).toEqual([]);
});

it('a hold opens the menu of the worn backpack with a finger too', () => {
  setup(FOOD);
  slot(BACKPACK).dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 5, isPrimary: true, bubbles: true }));
  vi.advanceTimersByTime(600);
  expect(labels()).toEqual(['Open', 'Look', 'Cancel']);
});

it('a finger that stays opens the menu, also while a key is held', () => {
  const { sent } = setup(FOOD, { kind: BODY });
  inBag().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX: 10, clientY: 10, shiftKey: true }));
  vi.advanceTimersByTime(600);
  expect(labels()).toContain('Look');
  expect(sent).toEqual([]);
});

it('a finger that moved while the page stood still drags, and opens no menu', () => {
  setup(FOOD, { kind: BODY });
  const at = { bubbles: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientY: 10 };
  inBag().dispatchEvent(new PointerEvent('pointerdown', { ...at, clientX: 10 }));
  vi.advanceTimersByTime(500); // The timer has run out; the movement is heard only now, with the next picture.
  inBag().dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: 60 }));
  vi.advanceTimersByTime(1000);
  expect(labels()).toEqual([]);
});
