import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import type { MapTileItem } from '../lib/net/common/types';
import { bindQuiver, QUIVER_SLOT } from '../lib/quiver';

const QUIVER = 35562, BLUE = 35848, ARROW = 3447;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function start(worn: MapTileItem | undefined = { id: QUIVER }) {
  const containers = new ContainerManager();
  const slots = new Map<number, MapTileItem>();
  if (worn) slots.set(QUIVER_SLOT, worn);
  const listeners = new Set<() => void>();
  const open = vi.fn(), close = vi.fn((id: number) => containers.markClosing(id)), changed = vi.fn(), empty = vi.fn(), shown = vi.fn();
  containers.subscribe(shown);
  const quiver = bindQuiver({
    containers, open, close, changed, empty, worn: slot => slots.get(slot),
    subscribeWorn: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  }, [QUIVER, BLUE], [ARROW]);
  const wear = (item?: MapTileItem) => {
    if (item) slots.set(QUIVER_SLOT, item); else slots.delete(QUIVER_SLOT);
    for (const listener of listeners) listener();
  };
  const answer = (id: number, counts: number[], itemId = QUIVER, hasParent = false) => containers.open({
    containerId: id, containerItemId: itemId, name: 'quiver', capacity: 6, hasParent, items: counts.map(count => ({ id: ARROW, count })),
  });
  return { containers, quiver, open, close, changed, empty, shown, wear, answer };
}

it('opens the worn quiver in the background and counts every shot', () => {
  const { containers, open, changed, empty, shown, wear, answer } = start();
  expect(open).not.toHaveBeenCalled(); // The windows of the last session close first.
  vi.advanceTimersByTime(1000);
  expect(open).toHaveBeenCalledExactlyOnceWith({ id: QUIVER }, 15);
  answer(15, [2, 100]);
  expect(changed).toHaveBeenLastCalledWith(102);
  wear({ id: QUIVER }); // The server repeats it at every shot.
  containers.updateItem(15, 0, { id: ARROW, count: 1 });
  expect(changed).toHaveBeenLastCalledWith(101);
  containers.removeItem(15, 0);
  expect(changed).toHaveBeenLastCalledWith(100);
  expect(empty).not.toHaveBeenCalled();
  containers.removeItem(15, 0);
  expect(changed).toHaveBeenLastCalledWith(0);
  expect(empty).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60_000);
  expect(open).toHaveBeenCalledOnce();
  // Nobody who shows windows hears of it.
  expect(containers.list).toEqual([]);
  expect(shown).not.toHaveBeenCalled();
});

it('shows the window when the player opens it, and puts it back instead of closing it', () => {
  const { containers, shown, answer } = start();
  vi.advanceTimersByTime(1000);
  answer(15, [50]);
  expect(containers.showKept(ARROW)).toBeNull();
  expect(containers.showKept(QUIVER)).toBe(15);
  expect(containers.list.map(c => c.id)).toEqual([15]);
  containers.updateItem(15, 0, { id: ARROW, count: 49 });
  expect(shown).toHaveBeenCalledTimes(2);
  expect(containers.hideKept(15)).toBe(true);
  expect(containers.list).toEqual([]);
  expect(containers.hideKept(3)).toBe(false);
});

it('asks again when using it only closed it, but not without end', () => {
  const { open, answer, changed } = start();
  vi.advanceTimersByTime(4000);
  expect(open).toHaveBeenCalledTimes(2);
  answer(15, [7]);
  expect(changed).toHaveBeenLastCalledWith(7);
  const silent = start();
  vi.advanceTimersByTime(30_000);
  expect(silent.open).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(60_000);
  expect(silent.open.mock.calls.length).toBeGreaterThan(4);
});

it('takes over a window the server opened again after the login', () => {
  const { containers, open, changed, answer } = start();
  answer(0, [30]);
  expect(changed).toHaveBeenLastCalledWith(30);
  expect(containers.list).toEqual([]);
  vi.advanceTimersByTime(5000);
  expect(open).not.toHaveBeenCalled();
  expect(containers.nextFreeId()).toBe(1);
});

it('leaves a quiver in the backpack alone', () => {
  const { containers, answer, changed } = start(undefined);
  answer(2, [30], QUIVER, true);
  vi.advanceTimersByTime(5000);
  expect(containers.list.map(c => c.id)).toEqual([2]);
  expect(changed).not.toHaveBeenCalled();
});

it('closes the window with the quiver it belongs to, and opens the new one', () => {
  const { containers, open, close, changed, wear, answer } = start();
  vi.advanceTimersByTime(1000);
  answer(15, [50]);
  vi.advanceTimersByTime(5000);
  wear({ id: BLUE });
  expect(close).toHaveBeenCalledExactlyOnceWith(15);
  expect(changed).toHaveBeenLastCalledWith(null);
  containers.close(15);
  expect(open).toHaveBeenLastCalledWith({ id: BLUE }, 15);
  answer(15, [10], BLUE);
  expect(changed).toHaveBeenLastCalledWith(10);
  wear(undefined);
  containers.close(15);
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(open).toHaveBeenCalledTimes(2);
  // The same kind of quiver, now in the backpack.
  wear({ id: QUIVER });
  answer(15, [50]);
  answer(15, [50], QUIVER, true);
  expect(close).toHaveBeenCalledTimes(3);
});

it('says where a quiver and arrows are worn', () => {
  const { quiver, wear } = start();
  expect(quiver.wornIn(QUIVER, null)).toBe(QUIVER_SLOT);
  expect(quiver.wornIn(ARROW, 10)).toBe(QUIVER_SLOT);
  expect(quiver.wornIn(1, 4)).toBe(4);
  // Today's graphics do not say where an arrow belongs.
  expect(quiver.wornIn(ARROW, null)).toBe(QUIVER_SLOT);
  wear(undefined);
  expect(quiver.wornIn(ARROW, 10)).toBe(10);
  expect(quiver.wornIn(ARROW, null)).toBeNull();
});

it('does nothing on a server without quivers', () => {
  const containers = new ContainerManager(), open = vi.fn(), changed = vi.fn();
  bindQuiver({ containers, open, close: vi.fn(), changed, empty: vi.fn(), worn: () => ({ id: QUIVER }), subscribeWorn: () => () => {} }, []);
  vi.advanceTimersByTime(60_000);
  expect(open).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it('leaves a quiver the player opens in the first second on screen, and does not use it again', () => {
  const { containers, open, changed, answer } = start();
  const id = containers.nextFreeId(false, true)!;
  vi.advanceTimersByTime(1200);
  expect(open).not.toHaveBeenCalled();
  answer(id, [50]);
  expect(changed).toHaveBeenLastCalledWith(50);
  expect(containers.list.map(c => c.id)).toEqual([id]);
  containers.hideKept(id);
  expect(containers.list).toEqual([]);
  vi.advanceTimersByTime(5000);
  expect(open).not.toHaveBeenCalled();
});

it('does not take a quiver on the floor for the worn one', () => {
  const { containers, open, answer } = start();
  answer(containers.nextFreeId()!, [9]);
  vi.advanceTimersByTime(1000);
  expect(open).toHaveBeenCalledOnce();
  expect(containers.list).toHaveLength(1);
});

it('shows the window as soon as it comes when the player opens it meanwhile', () => {
  const { containers, answer } = start();
  vi.advanceTimersByTime(1000);
  expect(containers.showKept(QUIVER)).toBe(15);
  answer(15, [50]);
  expect(containers.list.map(c => c.id)).toEqual([15]);
});

it('closes a late answer for a quiver taken off, and frees a number never answered', () => {
  const late = start();
  vi.advanceTimersByTime(1000);
  late.wear(undefined);
  late.answer(15, [50]);
  expect(late.close).toHaveBeenCalledExactlyOnceWith(15);
  const never = start();
  vi.advanceTimersByTime(1000);
  never.wear(undefined);
  vi.advanceTimersByTime(6000);
  const ids = Array.from({ length: 16 }, () => never.containers.nextFreeId(true));
  expect(ids).toEqual(Array.from({ length: 16 }, (_, i) => i));
});
