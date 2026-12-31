// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindItemDrag, cellUnder, markBagCell, markWornCell } from '../lib/itemDrag';
import { containerSlotPosition, inventorySlotPosition } from '../lib/net/common/virtualPosition';

let cell: HTMLElement, game: HTMLElement, stop: () => void;
const host = { grab: vi.fn((): string | null => 'sword'), picture: vi.fn(() => null), over: vi.fn(), drop: vi.fn() };
const click = vi.fn(), menu = vi.fn(), key = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<button><i></i></button><canvas></canvas>';
  [cell, game] = ['button', 'canvas'].map(tag => document.querySelector<HTMLElement>(tag)!);
  for (const mock of [...Object.values(host), click, menu, key]) mock.mockClear();
  stop = bindItemDrag(host);
  document.body.onclick = click;
  document.body.oncontextmenu = menu;
  document.body.onkeydown = key;
});
afterEach(() => { stop(); vi.runAllTimers(); vi.useRealTimers(); document.body.replaceChildren(); });

const pointer = (type: string, target: HTMLElement, x: number, init: PointerEventInit = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, buttons: type === 'pointerup' ? 0 : 1, clientX: x, ...init }));
const plain = (type: string, target: HTMLElement, init: MouseEventInit = {}) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init }));
const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const ghost = () => document.querySelector('.world-item-drag');
const begin = () => { pointer('pointerdown', cell, 0); pointer('pointermove', game, 50); };

it('knows the places that are marked', () => {
  const under = (target: Element) => cellUnder({ target } as unknown as MouseEvent)?.place;
  markBagCell(cell, 2, 5);
  expect(under(cell.firstElementChild!)).toEqual(containerSlotPosition(2, 5));
  markWornCell(cell, 6);
  expect(under(cell)).toEqual(inventorySlotPosition(6));
  expect(under(game)).toBeUndefined();
});

it('shows the thing beside the mouse, drops it once, and the click right behind is part of it', () => {
  begin();
  expect(ghost()).not.toBeNull();
  expect(host.over).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'pointermove' }), 'sword');
  pointer('pointerup', game, 60, { shiftKey: true });
  expect(ghost()).toBeNull();
  expect(host.over).toHaveBeenLastCalledWith(null);
  expect(host.drop).toHaveBeenCalledExactlyOnceWith('sword', expect.objectContaining({ shiftKey: true, clientX: 60 }));
  plain('click', cell);
  expect(click).not.toHaveBeenCalled();
  vi.runAllTimers();
  plain('click', cell);
  expect(click).toHaveBeenCalledOnce();
});

it('leaves a press that only shakes a click', () => {
  pointer('pointerdown', cell, 0); pointer('pointermove', cell, 12); pointer('pointerup', cell, 12);
  plain('click', cell);
  expect(click).toHaveBeenCalledOnce();
  expect(ghost()).toBeNull();
  expect(host.drop).not.toHaveBeenCalled();
});

it.each<[string, () => void]>([
  ['Escape', () => { escape(); }],
  ['the right button', () => { pointer('pointermove', game, 50, { button: 2, buttons: 3 }); }],
  ['leaving the window', () => { window.dispatchEvent(new Event('blur')); }],
  ['the browser', () => { pointer('pointercancel', game, 50); }],
])('%s calls it off, and nothing follows until the buttons are up', (_, off) => {
  begin();
  off();
  expect(ghost()).toBeNull();
  pointer('pointermove', cell, 90);
  expect(ghost()).toBeNull();
  plain('click', cell); // The left button can come up before the right one.
  pointer('pointerup', cell, 0);
  plain('contextmenu', cell);
  plain('click', cell);
  expect([host.drop, click, menu, key].map(mock => mock.mock.calls.length)).toEqual([0, 0, 0, 0]);
  vi.runAllTimers();
  escape();
  plain('contextmenu', cell);
  expect([menu, key].map(mock => mock.mock.calls.length)).toEqual([1, 1]);
});

it.each<[string, () => void]>([
  ['leaving the window', () => { window.dispatchEvent(new Event('blur')); }],
  ['the browser', () => { pointer('pointercancel', game, 50); }],
])('a key or a controller clicks again at once when %s ended it and the button never came up', (_, off) => {
  begin();
  off();
  cell.click();
  expect(click).toHaveBeenCalledOnce();
});

it('goes on when only the button with the focus loses it, as with every press on another thing', () => {
  pointer('pointerdown', cell, 0);
  cell.dispatchEvent(new FocusEvent('blur'));
  pointer('pointermove', game, 50);
  cell.dispatchEvent(new FocusEvent('blur'));
  pointer('pointerup', game, 50);
  expect(host.drop).toHaveBeenCalledOnce();
});

it('ends when the button came up outside the page, and the next click counts', () => {
  begin();
  pointer('pointermove', game, 60, { buttons: 0 });
  expect(ghost()).toBeNull();
  pointer('pointerup', game, 60);
  expect(host.drop).not.toHaveBeenCalled();
  vi.runAllTimers();
  plain('click', cell);
  expect(click).toHaveBeenCalledOnce();
});

it('says when it is a finger, which not every place lets drag', () => {
  for (const pointerType of ['touch', 'pen', 'mouse']) {
    pointer('pointerdown', cell, 0, { pointerType }); pointer('pointerup', cell, 0, { pointerType });
    expect(host.grab).toHaveBeenLastCalledWith(expect.anything(), pointerType !== 'mouse');
  }
});

it('never begins with the right button, both buttons, or where nothing lies', () => {
  const init = { button: 2, buttons: 2 };
  pointer('pointerdown', cell, 0, init); pointer('pointermove', game, 50, init); pointer('pointerup', game, 50, init);
  expect(host.grab).not.toHaveBeenCalled();
  pointer('pointerdown', cell, 0); pointer('pointermove', cell, 1, { buttons: 3 }); pointer('pointermove', game, 50); pointer('pointerup', game, 50);
  host.grab.mockReturnValueOnce(null);
  begin(); pointer('pointerup', game, 50);
  expect(host.drop).not.toHaveBeenCalled();
});

it.each<[string, PointerEventInit]>([
  ['the left button', { button: 0, buttons: 1, ctrlKey: true }],
  ['a left button that Ctrl makes the right one', { button: 2, buttons: 2, ctrlKey: true }],
])('on a Mac goes on with Ctrl held, though the browser asks for a menu: %s', (_, init) => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  pointer('pointerdown', cell, 0, init);
  const asked = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ctrlKey: true });
  cell.dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  pointer('pointermove', game, 50, { ...init, button: -1 });
  expect(ghost()).not.toBeNull();
  pointer('pointerup', game, 60, { button: init.button, ctrlKey: true });
  expect(host.drop).toHaveBeenCalledExactlyOnceWith('sword', expect.objectContaining({ ctrlKey: true }));
  vi.unstubAllGlobals();
});

it('elsewhere the right button never drags, also with Ctrl', () => {
  const init = { button: 2, buttons: 2, ctrlKey: true };
  pointer('pointerdown', cell, 0, init); pointer('pointermove', game, 50, init); pointer('pointerup', game, 50, { button: 2 });
  expect(host.grab).not.toHaveBeenCalled();
  expect(host.drop).not.toHaveBeenCalled();
});
