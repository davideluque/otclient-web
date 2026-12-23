// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { openInventoryScreen, type InventoryHost } from '../lib/gamepad/inventoryScreen';
import type { MapTileItem, WirePosition } from '../lib/net/common/types';

const BAG = 1, SWORD = 2, GOLD = 3, FOOD = 4;

function setup(over: Partial<InventoryHost> = {}, open = true) {
  const containers = new ContainerManager();
  const equipment = new Map<number, MapTileItem>([[3, { id: BAG }]]);
  const sent: unknown[][] = [];
  const log = (kind: string) => (...args: unknown[]) => [kind, ...args];
  const worn = new Set<() => void>();
  const floor = new Map<string, { id: number; count: number }>();
  const client = {
    send: (packet: unknown[]) => { sent.push(packet); return true; },
    getProtocol: () => ({
      actions: { buildMoveThing: log('move'), buildUseItem: log('use'), buildLookAt: log('look') },
      containers: { buildClose: log('close'), buildUp: log('up') },
    }),
  };
  const screen = openInventoryScreen({
    client: client as never, containers, equipment,
    subscribeEquipment: run => { worn.add(run); return () => worn.delete(run); },
    player: () => ({ x: 10, y: 10, z: 7 }),
    floorItem: (p: WirePosition) => {
      const item = floor.get(p.x + ',' + p.y);
      return item ? { position: p, thingId: item.id, stackPos: 1, count: item.count } : null;
    },
    renderThumb: () => null, capacity: () => 100,
    isContainer: id => id === BAG, isStackable: id => id === GOLD,
    wornIn: id => id === SWORD ? 6 : null, nameOf: () => null, useVerb: id => id === FOOD ? 'Eat' : null,
    armUseWith: vi.fn(), ...over,
  });
  const show = (id: number, items: MapTileItem[], name = 'backpack') =>
    containers.open({ containerId: id, containerItemId: BAG, name, capacity: 8, hasParent: false, items } as never);
  if (open) { show(0, [{ id: GOLD, count: 40 }, { id: SWORD }, { id: FOOD }]); sent.length = 0; }
  const press = (input: string, repeat = false) =>
    screen.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
  const tab = () => screen.el.querySelector('.gp-tabs [aria-pressed=true]')?.textContent;
  return { screen, containers, equipment, sent, floor, show, press, tab, hints: () => screen.el.querySelector('.gp-hints')?.textContent ?? '' };
}
/** Moves the cursor by tapping a slot: the test page has no layout to steer through. */
const point = (el: HTMLElement, place: string, index: number) =>
  el.querySelector<HTMLElement>('.inv-cell[data-place="' + place + '"][data-index="' + index + '"]')!.click();

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

describe('inventory screen', () => {
  it('opens the backpack, starts in it, and closes it again', () => {
    const t = setup({}, false);
    expect(t.sent).toEqual([['use', { x: 0xffff, y: 3, z: 0 }, BAG, 3, 0]]);
    t.show(0, [{ id: GOLD, count: 40 }]);
    expect(t.tab()).toBe('Backpack');
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['close', 0]);
    expect(document.querySelector('.inventory-screen')).toBeNull();
  });

  it('closes a bag that only arrives after the screen is gone', () => {
    const t = setup({}, false);
    t.press('back');
    expect(t.sent).toHaveLength(1);
    t.show(0, []);
    expect(t.sent.at(-1)).toEqual(['close', 0]);
  });

  it('leaves a container the player had open alone', () => {
    const t = setup();
    t.show(5, [{ id: GOLD, count: 3 }], 'dead rat');
    t.press('back');
    expect(t.sent).toEqual([['close', 0]]);
  });

  it('wears an item from the backpack with two presses', () => {
    const t = setup();
    point(t.screen.el, '0', 1);
    t.press('activate');
    expect(t.tab()).toBe('Equipment');
    expect(t.hints()).toContain('Wear');
    t.press('activate');
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 0x40, z: 1 }, SWORD, 1, { x: 0xffff, y: 6, z: 0 }, 1]]);
    expect(t.tab()).toBe('Backpack');
  });

  it('loots part of a stack onto the same coins in the backpack', () => {
    const t = setup();
    t.show(5, [{ id: GOLD, count: 20 }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.press('l2');
    t.press('activate'); t.press('activate');
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 0x45, z: 0 }, GOLD, 0, { x: 0xffff, y: 0x40, z: 0 }, 19]]);
  });

  it('sends nothing when the carried item is no longer where it was', () => {
    const t = setup();
    point(t.screen.el, '0', 1);
    t.press('activate');
    t.containers.addItem(0, { id: FOOD }); // Everything moves up one slot.
    t.press('activate');
    expect(t.sent).toEqual([]);
  });

  it('drops a carried item when its container closes', () => {
    const t = setup();
    t.show(5, [{ id: SWORD }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.press('activate');
    t.containers.close(5);
    expect(t.hints()).not.toContain('Cancel');
    t.press('activate');
    expect(t.sent.filter(p => p[0] === 'move')).toEqual([]);
  });

  it('circle first cancels a move, then leaves', () => {
    const t = setup();
    t.press('activate');
    t.press('back');
    expect(t.screen.el.isConnected).toBe(true);
    t.press('back');
    expect(t.screen.el.isConnected).toBe(false);
    expect(t.sent).toEqual([['close', 0]]);
  });

  it('shows what is on the floor and picks it up', () => {
    const t = setup();
    t.floor.set('11,10', { id: GOLD, count: 7 });
    t.screen.update(1000);
    point(t.screen.el, 'floor', 5);
    t.press('activate'); t.press('activate');
    expect(t.sent).toEqual([['move', { x: 11, y: 10, z: 7 }, GOLD, 1, { x: 0xffff, y: 0x40, z: 0 }, 7]]);
  });

  it('eats with the square button and names what it does', () => {
    const t = setup();
    point(t.screen.el, '0', 2);
    expect(t.hints()).toContain('Eat');
    t.press('square');
    expect(t.sent).toEqual([['use', { x: 0xffff, y: 0x40, z: 2 }, FOOD, 2, 0]]);
  });
});
