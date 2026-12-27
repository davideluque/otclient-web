// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { isReady, itemHotkey, oncePerPress, parseHotkey } from '../lib/hotkey';
import { validBinding } from '../lib/gamepad/bindings';
import { hotkeyName } from '../lib/gamepad/hotkeyArt';
import { whyNot } from '../lib/gamepad/hotkeyOwner';
import { createHotkeySlots } from '../lib/gamepad/hotkeySlots';
import { drawHotkeyItem, hotkeyItemHeals, itemHotkeys, setHotkeyItems, useHotkeyItem, type HotkeyItemsHost } from '../lib/items/hotkeyItems';
import { pressHotkeyItem } from '../lib/jamera/pressHotkeyItem';
import { buildUseItemPacket } from '../lib/net/7.6/actionsProtocol';

const names: Record<number, string> = { 1: 'bag', 2: 'health potion', 3: 'sudden death rune', 4: 'ham', 5: 'rope', 6: 'gold coin', 7: 'vial', 8: 'plate armor', 9: 'ultimate healing rune' };
const carried = (...items: [id: number, count?: number][]) => items.map(([id, count]) => ({ item: { id, count }, from: { position: { x: 0xffff, y: 64, z: 0 }, thingId: id, stackPos: 0 } }));
const use = vi.fn();
let bag = carried();
const host: HotkeyItemsHost = {
  kinds: {
    isContainer: id => id === 1, needsTarget: id => [2, 3, 5, 7, 9, 99].includes(id), useVerb: id => id === 4 ? 'Eat' : null,
    wornIn: id => id === 8 ? 4 : null, nameOf: id => names[id] ?? null,
  },
  picture: () => document.createElement('canvas'), holdsFluid: id => id === 7, special: id => id === 6, carried: () => bag, use,
};

// Has to stay the first test: afterwards the items are known.
it('draws an item as soon as the files of the game are there', () => {
  const kept = document.body.appendChild(document.createElement('div')), changed = document.body.appendChild(document.createElement('div'));
  drawHotkeyItem(kept, parseHotkey('item:self:2').item!);
  drawHotkeyItem(changed, parseHotkey('item:self:2').item!);
  expect(kept.querySelector('canvas')).toBeNull();
  expect(hotkeyName('item:self:2')).toBe('Item');
  changed.replaceChildren();
  // The buttons in the game are drawn before that too, and take the name as well.
  const buttons = document.body.appendChild(document.createElement('aside'));
  createHotkeySlots(buttons, () => {}).draw(['item:self:2']);
  expect(buttons.textContent).not.toContain('Health potion');
  setHotkeyItems(host);
  expect(kept.querySelector('canvas')).not.toBeNull();
  expect(changed.childElementCount).toBe(0);
  expect(buttons.textContent).toContain('Health potion');
  expect(buttons.querySelector('canvas')).not.toBeNull();
});

beforeEach(() => { bag = carried(); use.mockClear(); });

it('writes an item as text and reads it back', () => {
  for (const item of [{ id: 266, how: 'self', subType: 0 }, { id: 2874, how: 'with', subType: 7 }] as const) {
    const hotkey = parseHotkey(itemHotkey(item));
    expect(hotkey.item).toEqual(item);
    expect(oncePerPress(hotkey)).toBe(true);
    expect(isReady(hotkey)).toBe(false); // It is no spell.
  }
  for (const no of ['item:throw:266', 'item:self:65536', 'item:self:7:256', 'item:self:']) expect(parseHotkey(no).item, no).toBeUndefined(); // More would arrive as another item.
  expect(validBinding('item:self:266')).toBe('item:self:266');
  expect(whyNot('item:self:266', 'knight', 1)).toBeNull();
  expect(hotkeyName('item:target:3')).toBe('Sudden death rune · Target');
});

it('offers what helps first, then runes, then the rest', () => {
  bag = carried([1], [5], [4, 3], [3, 5], [2, 1], [2, 8], [9, 1]);
  expect(itemHotkeys()).toEqual(['item:self:2', 'item:self:9', 'item:with:2', 'item:with:9', 'item:target:3', 'item:with:3', 'item:use:4', 'item:with:5']);
});

it('leaves out bags, armor and coins', () => {
  bag = carried([1], [8], [6, 100]);
  expect(itemHotkeys()).toEqual([]);
});

it('keeps vials apart by what they hold, and offers everything for a thing without a name', () => {
  bag = carried([7, 2], [7, 7]);
  expect(itemHotkeys()).toEqual(['item:self:7:2', 'item:with:7:2', 'item:self:7:7', 'item:with:7:7']);
  expect([hotkeyName('item:self:7:2'), hotkeyName('item:self:7:7')]).toEqual(['Vial (kind 2)', 'Vial (kind 7)']);
  bag = carried([99]);
  expect(itemHotkeys()).toEqual(['item:self:99', 'item:target:99', 'item:with:99']);
});

it('still shows the item on the button when none is left', () => {
  expect(itemHotkeys('item:self:2')).toEqual(['item:self:2']);
  expect(itemHotkeys('exura')).toEqual([]);
  bag = carried([2]);
  expect(itemHotkeys('item:self:2')).toEqual(['item:self:2', 'item:with:2']);
});

it('knows what gives health back: such a button stays free after a fight', () => {
  const heals = (binding: string) => hotkeyItemHeals(parseHotkey(binding).item!);
  expect(['item:self:2', 'item:self:9'].map(heals)).toEqual([true, true]);
  expect(['item:with:2', 'item:target:3', 'item:use:4', 'item:self:7:2', 'item:self:99'].map(heals)).toEqual([false, false, false, false, false]);
});

function press(binding: string, targetId = 0) {
  const interactions = { armUseWith: vi.fn(), useWithCreature: vi.fn(), useWithBattleTarget: vi.fn() }, sent: number[][] = [], notice = vi.fn();
  useHotkeyItem(parseHotkey(binding).item!);
  const item = use.mock.lastCall![0];
  pressHotkeyItem(item, { actions: { buildUseItem: buildUseItemPacket }, send: packet => { sent.push([...packet.toUint8Array()]); }, interactions, selfId: 11, targetId, notice });
  return { ...interactions, sent, notice };
}
const anywhere = (thingId: number, stackPos = 0) => ({ position: { x: 0xffff, y: 0, z: 0 }, thingId, stackPos });

it('uses food by its kind, wherever it lies', () => {
  const { sent, armUseWith } = press('item:use:4');
  expect(sent).toEqual([[0x82, 0xff, 0xff, 0, 0, 0, 4, 0, 0, 0]]);
  expect(armUseWith).not.toHaveBeenCalled();
});

it('uses a potion on the player, and tells a vial by what it holds', () => {
  const potion = press('item:self:2', 77);
  expect(potion.armUseWith).toHaveBeenCalledWith(anywhere(2));
  expect(potion.useWithCreature).toHaveBeenCalledWith(11);
  expect(potion.useWithBattleTarget).not.toHaveBeenCalled();
  expect(press('item:self:7:7').armUseWith).toHaveBeenCalledWith(anywhere(7, 7));
});

it('uses a rune on the one who is attacked, and on nobody without a target', () => {
  expect(press('item:target:3', 77).useWithBattleTarget).toHaveBeenCalledWith(77);
  const none = press('item:target:3');
  expect(none.armUseWith).not.toHaveBeenCalled();
  expect(none.notice).toHaveBeenCalledOnce();
});

it('lets the player choose the target', () => {
  const { armUseWith, useWithCreature, useWithBattleTarget } = press('item:with:5', 77);
  expect(armUseWith).toHaveBeenCalledWith(anywhere(5));
  expect(useWithCreature).not.toHaveBeenCalled();
  expect(useWithBattleTarget).not.toHaveBeenCalled();
});
