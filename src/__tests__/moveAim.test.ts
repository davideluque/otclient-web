// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { TILE_SIZE } from '../constants';
import { openUseWithAim } from '../lib/gamepad/useWithAim';
import { openMoveAim } from '../lib/gamepad/moveAim';
import type { GameWorld } from '../lib/GameWorld';
import type { FloorItem, InteractionsHandle } from '../lib/jamera/interactions';

afterEach(() => { document.body.replaceChildren(); });

function setup(canPickUp = true) {
  const item: FloorItem = { canPickUp, position: { x: 101, y: 100, z: 7 }, thingId: 50, stackPos: 1, count: 3, item: { id: 50, count: 3 } };
  const lying: { now: FloorItem | null } = { now: item };
  const root = new Container();
  const moveFloorItem = vi.fn(() => true), onClose = vi.fn();
  const world = { playerX: 100, playerY: 100, playerZ: 7, onChange: vi.fn() } as unknown as GameWorld;
  const extent = { left: 3.4, right: 4.5, top: 2.5, bottom: 3.9 };
  const aim = openMoveAim(root, world, { floorItem: () => lying.now, moveFloorItem } as unknown as InteractionsHandle, item,
    { itemName: 'crate', reach: () => extent, onClose });
  const press = (input: string, repeat = false) => aim.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
  return { aim, item, lying, root, extent, moveFloorItem, onClose, press, hints: () => aim.el.querySelector('.gp-hints')!.textContent };
}

describe('Move from the tile menu (#807)', () => {
  it('steps once per D-pad repeat and confirms the destination once', () => {
    const t = setup();
    expect(t.aim.el.textContent).toContain('Move crate where?');
    expect(t.hints()).not.toContain('Move here');
    t.press('activate');
    expect(t.moveFloorItem).not.toHaveBeenCalled(); // Still on its own tile.
    for (let step = 1; step <= 3; step++) {
      t.press('right', step > 1);
      expect(t.root.children[0].x).toBe((101 + step) * TILE_SIZE);
    }
    expect(t.hints()).toContain('Move here');
    t.press('activate', true);
    expect(t.moveFloorItem).not.toHaveBeenCalled();
    t.press('activate');
    expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 104, y: 100, z: 7 });
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(t.root.children).toHaveLength(0);
  });

  it('keeps the whole ring visible at every edge and moves the hints out of its way', () => {
    const t = setup(), ring = t.root.children[0];
    for (const [direction, x, y] of [['right',104,100], ['down',104,103], ['left',98,103], ['up',98,98]] as const) {
      for (let i = 0; i < 10; i++) t.press(direction, i > 0);
      expect([ring.x, ring.y]).toEqual([x * TILE_SIZE, y * TILE_SIZE]);
      expect(t.aim.el.classList.contains('above')).toBe(y === 103);
    }
    t.extent.left = t.extent.top = 1.6;
    t.aim.update();
    expect([ring.x, ring.y]).toEqual([99 * TILE_SIZE, 99 * TILE_SIZE]);
    t.press('activate');
    expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 99, y: 99, z: 7 });
  });

  it('puts it in the backpack with square, and leaves it with circle', () => {
    const t = setup();
    t.press('square');
    expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 0xffff, y: 3, z: 0 });
    const u = setup();
    u.press('back');
    expect(u.moveFloorItem).not.toHaveBeenCalled();
    expect(u.aim.el.isConnected).toBe(false);
  });

  it('offers no backpack shortcut for a large object', () => {
    const t = setup(false);
    expect(t.hints()).not.toContain('backpack');
    t.press('square');
    expect(t.moveFloorItem).not.toHaveBeenCalled();
    t.press('right');
    t.press('activate');
    expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 102, y: 100, z: 7 });
  });

  it('goes away when somebody else takes the thing', () => {
    const t = setup();
    t.aim.update();
    expect(t.aim.el.isConnected).toBe(true);
    t.lying.now = null;
    t.aim.update();
    expect(t.aim.el.isConnected).toBe(false);
  });
});

it('starts away from the player, stays on free neighbours and clears the ring after Push or Cancel', () => {
  const root = new Container(), push = vi.fn(() => true), mark = vi.fn();
  const from = { creatureId: 2, position: { x: 101, y: 100, z: 7 }, name: 'Rat' };
  const world = { playerX: 100, playerY: 100, playerZ: 7 } as GameWorld;
  const targets = () => [99, 100].map(y => ({ x: 102, y, z: 7 }));
  const interactions = { pushes: { aim: mark, targets, push } } as unknown as InteractionsHandle;
  for (const end of ['back', 'activate']) {
    const aim = openMoveAim(root, world, interactions, from, {
      itemName: from.name, reach: () => ({ left: 3, right: 3, top: 3, bottom: 3 }), onClose: vi.fn(),
    });
    const press = (input: string) => aim.el.dispatchEvent(new CustomEvent('pad-input', { detail: { input } }));
    expect(mark).toHaveBeenLastCalledWith(from);
    expect(aim.el.textContent).not.toContain('backpack');
    const ring = root.children[0];
    expect([ring.x, ring.y]).toEqual([102 * TILE_SIZE, 100 * TILE_SIZE]);
    press('up');
    press('up');
    press('left');
    expect([ring.x, ring.y]).toEqual([102 * TILE_SIZE, 99 * TILE_SIZE]);
    press(end);
    expect(root.children).toHaveLength(0);
    expect(mark).toHaveBeenLastCalledWith(null);
    if (end === 'back') expect(push).not.toHaveBeenCalled();
  }
  expect(push).toHaveBeenCalledExactlyOnceWith(from, targets()[0]);
});

describe('aiming from the inventory', () => {
  function aimAtSelf(drop = false, valid = () => true) {
    const root = new Container(), done = vi.fn(), useWithCreature = vi.fn(), cancelUseWith = vi.fn();
    const world = { playerX: 100, playerY: 100, playerZ: 7, playerCreatureId: 1,
      getCreature: (id: number) => ({ id, x: id === 1 ? 100 : 102, y: 100, z: 7 }) } as unknown as GameWorld;
    const aim = openUseWithAim(root, world, { useWithCreature, cancelUseWith, useWithArmed: !drop } as unknown as InteractionsHandle, {
      startOnSelf: true, valid, itemName: 'rune', targetId: 2, facing: 1, onClose: vi.fn(),
      reach: () => ({ left: 3, right: 3, top: 2, bottom: 2 }),
      drop: drop ? { label: 'Drop 25 health potions', amount: 25, thumb: null, done } : undefined,
    });
    const press = (input: string) => aim.el.dispatchEvent(new CustomEvent('pad-input', { detail: { input, repeat: false } }));
    return { aim, root, press, useWithCreature, done };
  }

  it('starts on yourself even with a target and confirms once', () => {
    const t = aimAtSelf();
    expect(t.aim.el.textContent).toContain('Use rune on yourself');
    t.press('activate');
    expect(t.useWithCreature).toHaveBeenCalledExactlyOnceWith(1);
    expect(t.root.children).toHaveLength(0);
  });

  it('checks the original item again when confirming', () => {
    const t = aimAtSelf(false, () => false);
    t.press('activate');
    expect(t.useWithCreature).not.toHaveBeenCalled();
    expect(t.root.children).toHaveLength(0);
  });

  it('aims a drop on the visible map, or goes back without using the item', () => {
    const t = aimAtSelf(true);
    t.aim.update();
    expect(t.aim.el.textContent).toContain('Drop 25 health potions');
    expect(t.aim.el.textContent).toContain('Drop here');
    t.press('right'); t.press('right'); t.press('right'); t.press('up'); t.press('activate');
    expect(t.done).toHaveBeenCalledExactlyOnceWith({ x: 102, y: 99, z: 7 });
    expect(t.root.children).toHaveLength(0);
    const back = aimAtSelf(true);
    back.press('back');
    expect(back.done).toHaveBeenCalledExactlyOnceWith(null);
    expect(back.useWithCreature).not.toHaveBeenCalled();
  });
});
