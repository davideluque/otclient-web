// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isReady, itemHotkey, oncePerPress, parseHotkey } from '../lib/hotkey';
import { validBinding } from '../lib/gamepad/bindings';
import { hotkeyName } from '../lib/gamepad/hotkeyArt';
import { whyNot } from '../lib/gamepad/hotkeyOwner';
import { createHotkeySlots } from '../lib/gamepad/hotkeySlots';
import { openBindings } from '../lib/gamepad/editor';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { bindTouchHotkeys } from '../lib/jamera/touchHotkeysBinding';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { carriedItemMenu } from '../lib/jamera/carriedItemMenu';
import { drawHotkeyItem, hotkeyItemCount, hotkeyItemHeals, itemHotkeys, noteHotkeyUse, refreshHotkeyItems, setCarriedAmounts, setHotkeyItems, somethingNewCarried, useHotkeyItem, type HotkeyItemsHost } from '../lib/items/hotkeyItems';
import { pressHotkeyItem } from '../lib/jamera/pressHotkeyItem';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { DatAttr } from '../lib/dat';

const protocol = resolveProtocolProfile('860').createGameProtocol();

const names: Record<number, string> = { 1: 'bag', 2: 'health potion', 3: 'sudden death rune', 4: 'ham', 5: 'rope', 6: 'gold coin', 7: 'vial', 8: 'plate armor', 9: 'ultimate healing rune', 12: 'steel axe', 13: 'machete' };
const carried = (...items: [id: number, count?: number][]) => items.map(([id, count]) => ({ item: { id, count }, from: { position: { x: 0xffff, y: 64, z: 0 }, thingId: id, stackPos: 0 } }));
const use = vi.fn(), notice = vi.fn(), putOnHotkey = vi.fn();
let bag = carried(), windows = 1;
const host: HotkeyItemsHost = {
  kinds: {
    isContainer: id => id === 1, needsTarget: id => [2, 3, 5, 7, 9, 12, 13, 99].includes(id), useVerb: id => id === 4 ? 'Eat' : null,
    wornIn: id => id === 8 ? 4 : id === 12 || id === 13 ? 6 : null, nameOf: id => names[id] ?? null,
  },
  picture: () => document.createElement('canvas'), holdsFluid: id => id === 7, special: id => id === 6, carried: () => bag, openBags: () => windows, use, notice, putOnHotkey,
};

/** The number on a button with the potion. */
function drawn(): () => string | undefined {
  const art = document.body.appendChild(document.createElement('div'));
  drawHotkeyItem(art, potion);
  return () => art.querySelector<HTMLElement>('.pad-item')!.dataset.left;
}

beforeEach(() => {
  bag = carried();
  windows = 1;
  vi.clearAllMocks();
  setHotkeyItems(host);
});
afterEach(() => {
  setHotkeyItems(null);
  resetItemWireFlags();
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

it('draws an item as soon as the files of the game are there', () => {
  setHotkeyItems(null);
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

it('writes an item as text and reads it back', () => {
  for (const item of [{ id: 266, how: 'self', subType: 0 }, { id: 2874, how: 'with', subType: 7 }] as const) {
    const hotkey = parseHotkey(itemHotkey(item));
    expect(hotkey.item).toEqual(item);
    expect(oncePerPress(hotkey)).toBe(true);
    expect(isReady(hotkey)).toBe(false); // It is no spell.
  }
  for (const no of ['item:throw:266', 'item:self:65536', 'item:self:7:256', 'item:self:']) expect(parseHotkey(no).item, no).toBeUndefined(); // More would arrive as another item.
  expect(validBinding('item:self:266')).toBe('item:self:266');
  expect(validBinding('item:self:0')).toBe('');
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
  const noteUse = vi.fn();
  pressHotkeyItem(item, { actions: protocol.actions, noteUse, send: packet => { sent.push([...packet.toUint8Array()]); }, interactions, selfId: 11, targetId, notice });
  return { ...interactions, sent, notice, noteUse };
}
const anywhere = (thingId: number, stackPos = 0) => ({ position: { x: 0xffff, y: 0, z: 0 }, thingId, stackPos });

it('uses food by its kind, wherever it lies', () => {
  const { sent, armUseWith, noteUse } = press('item:use:4');
  expect(noteUse).toHaveBeenCalledOnce();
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

const potion = parseHotkey('item:self:2').item!;
function status(text: string) {
  const packet = new OutputPacket();
  packet.addU8(24);
  packet.addString(text);
  const { itemUse } = protocol.chat.parseTextMessage(new InputPacket(packet.toArrayBuffer()));
  if (itemUse) noteHotkeyUse(itemUse);
  return itemUse;
}

it('adds stacks and worn things, keeping fluids separate and never counting a fluid as a stack', () => {
  setItemWireFlags({ items: [{ id: 2, attrs: new Map([[DatAttr.Stackable, true]]) }] });
  bag = carried([2, 4], [2, 8], [2], [7, 7], [7, 2]);
  bag[2].from.position.y = 5;
  refreshHotkeyItems();
  expect(hotkeyItemCount(potion)).toBe(13);
  expect(hotkeyItemCount(parseHotkey('item:with:7:7').item!)).toBe(1);
  bag = carried();
  refreshHotkeyItems();
  expect(hotkeyItemCount(potion)).toBeUndefined();
  useHotkeyItem(potion);
  expect(use).toHaveBeenCalledOnce();
});

it('reads the number before use, keeps it for closed bags and forgets it on an uncounted use or a new login', () => {
  expect(status('Using one of 23 health potions...')).toEqual({ name: 'health potions', left: 22 });
  status('Using the last strong health potion...');
  expect(status('You see a health potion.')).toBeUndefined();
  expect(hotkeyItemCount(potion)).toBe(22);
  status('Using one of health potion...');
  expect(hotkeyItemCount(potion)).toBeUndefined();
  status('Using the last health potion...');
  setHotkeyItems(host);
  expect(hotkeyItemCount(potion)).toBeUndefined();
});

it('keeps the picture, stops only on a known zero and uses again after restocking', () => {
  const buttons = document.body.appendChild(document.createElement('aside'));
  createHotkeySlots(buttons, () => {}).draw(['item:self:2', 'item:with:2']);
  const counts = () => [...buttons.querySelectorAll<HTMLElement>('.pad-item')].map(one => one.dataset.left);
  expect(counts()).toEqual([undefined, undefined]);
  status('Using one of 2 health potions...');
  expect(counts()).toEqual(['1', '1']);
  status('Using the last health potion...');
  expect(counts()).toEqual(['0', '0']);
  expect(buttons.querySelectorAll('canvas')).toHaveLength(2);
  useHotkeyItem(potion);
  expect(use).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalledWith('No health potions left.');
  bag = carried([2]);
  refreshHotkeyItems();
  expect(counts()).toEqual(['1', '1']);
  bag = carried();
  refreshHotkeyItems();
  useHotkeyItem(potion);
  expect(use).toHaveBeenCalledOnce();
});

it('shows exactly what the server says is carried, also zero and also before the files are there (#1262)', () => {
  setHotkeyItems(null);
  setCarriedAmounts(new Map([[2, 6]]));
  setHotkeyItems(host);
  const shown = drawn();
  expect(shown()).toBe('6');
  bag = carried([2]);
  refreshHotkeyItems();
  status('Using one of 6 health potions...'); // Perhaps it failed: the next list tells.
  expect(shown()).toBe('6');
  setCarriedAmounts(new Map([[4, 1]]));
  expect(shown()).toBe('0');
  useHotkeyItem(potion);
  expect(use).not.toHaveBeenCalled();
  setCarriedAmounts(null); // It cannot say now: what lies in the open bags is all that is known.
  expect([hotkeyItemCount(potion), hotkeyItemCount(parseHotkey('item:with:3').item!)]).toEqual([5, undefined]);
  setHotkeyItems(null);
  setHotkeyItems(host);
  expect(hotkeyItemCount(parseHotkey('item:with:3').item!)).toBeUndefined();
});

it('forgets the number of the last use when potions leave an open bag another way (#1262)', () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  bag = carried([2], [2]);
  refreshHotkeyItems();
  status('Using one of 7 health potions...');
  const shown = drawn();
  bag = carried([2]); // The one just used.
  refreshHotkeyItems();
  expect(shown()).toBe('6');
  vi.advanceTimersByTime(1000);
  windows = 0;
  bag = carried(); // Only the window closed.
  refreshHotkeyItems();
  expect(shown()).toBe('6');
  windows = 1;
  bag = carried([2]);
  refreshHotkeyItems();
  expect(shown()).toBe('6');
  bag = carried(); // Sold.
  refreshHotkeyItems();
  expect(shown()).toBeUndefined();
});

it('counts closed bags with the number of the server, and tries again after something new came into one', () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  bag = carried([2], [2]);
  refreshHotkeyItems();
  status('Using one of 23 health potions...');
  expect(hotkeyItemCount(potion)).toBe(22);
  bag = carried();
  refreshHotkeyItems();
  status('Using the last health potion...');
  useHotkeyItem(potion);
  somethingNewCarried(); // The empty flask.
  useHotkeyItem(potion);
  expect(use).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  somethingNewCarried();
  expect(hotkeyItemCount(potion)).toBeUndefined();
  useHotkeyItem(potion);
  expect(use).toHaveBeenCalledOnce();
});

it('a held finger and the browser repeating a key both use just one', () => {
  vi.useFakeTimers();
  characterHotkeys.enter(null);
  characterHotkeys.words[0] = 'item:self:2';
  characterHotkeys.repeat[0] = true;
  const touch = bindTouchHotkeys({ combat: () => null, mana: () => null, say: vi.fn(), actions: {} });
  const off = bindDesktopShortcuts(touch.key, vi.fn());
  const first = touch.el.querySelector<HTMLElement>('ul.on li')!;
  first.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }));
  vi.advanceTimersByTime(600);
  window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
  first.click();
  expect(use).toHaveBeenCalledOnce();
  for (const repeat of [false, true, true]) document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Digit1', repeat }));
  expect(use).toHaveBeenCalledTimes(2);
  off();
  touch.destroy();
});

const click = (label: string) => [...document.querySelectorAll('button')].find(button => button.textContent === label)!.click();

it('opens Hotkeys from the carried item, then assigns only that item to the chosen slot', () => {
  const words = Array<string>(24).fill(''), change = vi.fn();
  putOnHotkey.mockImplementationOnce(itemChoices => openBindings(words, change, { itemChoices, touch: {} }));
  const client = { getProtocol: () => protocol } as GameClient;
  const [{ item, from }] = carried([2]);
  const { menu } = carriedItemMenu(client, host.kinds, from, 1, { item, toBackpack: null, windowId: () => 0 });
  menu.actions.find(action => action.label === 'Put on a hotkey…')!.onSelect();
  const slot = document.querySelector<HTMLButtonElement>('[data-spot="2"]')!;
  slot.dispatchEvent(new PointerEvent('pointerdown'));
  slot.click();
  click('Put here');
  expect(change).not.toHaveBeenCalled();
  click('On yourself');
  expect(words[2]).toBe('item:self:2');
  expect(change).toHaveBeenCalledOnce();
  expect(document.querySelector('.pad-editor')).toBeNull();
});

it('changes a controller slot from the Items tab and turns repeat off', () => {
  bag = carried([4], [3]);
  refreshHotkeyItems();
  const words = Array<string>(24).fill('exura'), repeatSlots = Array<boolean>(24).fill(true);
  const page = openBindings(words, vi.fn(), { repeatSlots });
  click('Change…');
  click('Items');
  page.el.querySelector<HTMLButtonElement>('[aria-label="Sudden death rune · On your target"]')!.click();
  expect(words[0]).toBe('item:target:3');
  expect(repeatSlots[0]).toBe(false);
  expect(page.el.querySelector('[data-spot="0"] [data-left="1"] canvas')).not.toBeNull();
  page.close();
});

it('offers no weapon, except one that is a tool', () => {
  bag = carried([12], [13], [5]);
  expect(itemHotkeys()).toEqual(['item:with:13', 'item:with:5']);
});
