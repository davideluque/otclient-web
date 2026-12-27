// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { bindItemDrag, dropPlace, markBagCell, markWornCell, type DragHost } from '../lib/itemDrag';
import type { CarriedThing } from '../lib/jamera/carriedThings';
import { containerSlotPosition, inventorySlotPosition } from '../lib/net/common/virtualPosition';

const SWORD = { id: 10 }, HAM = { id: 14, count: 5 };
const tile = { x: 100, y: 200, z: 7 };
let under: Element | null, carried: CarriedThing[], move: Mock<DragHost['move']>, refused: Mock<() => void>, gone: Mock<() => void>, stop: () => void;
const at = (item: { id: number }, position: CarriedThing['from']['position']): CarriedThing => ({ item, from: { position, thingId: item.id, stackPos: 0 } });

/** A bag with two places, a head, and the game behind them. */
const el: Record<'first' | 'second' | 'head' | 'edge' | 'game', HTMLElement> = {} as never;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="container-pane"><i></i><button></button><button></button></div><div class="inventory-pane"><div></div></div><canvas></canvas>';
  const [first, second] = document.querySelectorAll('button');
  Object.assign(el, { first, second, head: document.querySelector('.inventory-pane div'), edge: document.querySelector('i'), game: document.querySelector('canvas') });
  markBagCell(el.first, 2, 0); markBagCell(el.second, 2, 1); markWornCell(el.head, 1);
  document.elementFromPoint = () => under;
  carried = [at(SWORD, containerSlotPosition(2, 0)), at(HAM, containerSlotPosition(2, 1))];
  move = vi.fn<DragHost['move']>();
  refused = vi.fn<() => void>();
  gone = vi.fn<() => void>();
  stop = bindItemDrag({ carried: () => carried, tileAt: event => event.target === el.game ? tile : null, move, refused, gone });
});
afterEach(() => { stop(); vi.runAllTimers(); vi.useRealTimers(); document.body.replaceChildren(); });

const pointer = (type: string, target: HTMLElement, x: number, init: PointerEventInit = {}) => {
  under = target;
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 0, ...init }));
};
const drag = (from: HTMLElement, to: HTMLElement) => { pointer('pointerdown', from, 0); pointer('pointermove', to, 50); pointer('pointerup', to, 50); };

it('moves a thing to another place, the body or the ground', () => {
  drag(el.first, el.second);
  drag(el.first, el.head);
  drag(el.first, el.game);
  expect(move.mock.calls.map(call => call.slice(0, 2))).toEqual([containerSlotPosition(2, 1), inventorySlotPosition(1), tile].map(to => [carried[0], to]));
  expect(document.querySelector('.item-drag')).toBeNull();
});

it('does nothing between the places, on the same place or beside everything', () => {
  drag(el.first, el.edge);
  drag(el.first, el.first);
  drag(el.first, document.body);
  drag(el.head, el.game); // Nothing is worn there.
  expect(move).not.toHaveBeenCalled();
  expect(refused).toHaveBeenCalledTimes(2); // Putting it back is no mistake.
  expect(dropPlace(0, 0)).toBeUndefined();
});

it('leaves a click a click, and swallows only the one after a drag', () => {
  const click = vi.fn();
  el.first.addEventListener('click', click);
  pointer('pointerdown', el.first, 0); pointer('pointermove', el.first, 2); pointer('pointerup', el.first, 2);
  el.first.click();
  expect(click).toHaveBeenCalledOnce();
  drag(el.first, el.first);
  el.first.click();
  expect(click).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(5);
  el.first.click();
  expect(click).toHaveBeenCalledTimes(2);
  expect(move).not.toHaveBeenCalled();
});

it('follows the item when the bag changes, and drops nothing that is gone', () => {
  pointer('pointerdown', el.first, 0); pointer('pointermove', el.head, 50);
  carried = [at(HAM, containerSlotPosition(2, 0)), at(SWORD, containerSlotPosition(2, 1))];
  pointer('pointerup', el.head, 50);
  expect(move).toHaveBeenLastCalledWith(carried[1], inventorySlotPosition(1), expect.anything());
  pointer('pointerdown', el.first, 0); pointer('pointermove', el.head, 50);
  carried = [];
  pointer('pointerup', el.head, 50);
  expect(move).toHaveBeenCalledOnce();
  expect(gone).toHaveBeenCalledOnce();
});

it('leaves a finger and the right button alone, and ends when the button came up elsewhere', () => {
  for (const init of [{ pointerType: 'touch' }, { button: 2 }]) {
    pointer('pointerdown', el.first, 0, init); pointer('pointermove', el.head, 50, init); pointer('pointerup', el.head, 50, init);
  }
  pointer('pointerdown', el.first, 0); pointer('pointermove', el.head, 50);
  expect(document.querySelector('.item-drag')).not.toBeNull();
  pointer('pointermove', el.head, 60, { buttons: 0 });
  expect(document.querySelector('.item-drag')).toBeNull();
  pointer('pointerup', el.head, 60);
  expect(move).not.toHaveBeenCalled();
});
