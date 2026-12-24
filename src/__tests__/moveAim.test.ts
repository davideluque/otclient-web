// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { openMoveAim } from '../lib/gamepad/moveAim';
import type { GameWorld } from '../lib/GameWorld';
import type { FloorItem, InteractionsHandle } from '../lib/jamera/interactions';

afterEach(() => { document.body.replaceChildren(); });

function setup() {
  const item: FloorItem = { position: { x: 101, y: 100, z: 7 }, thingId: 50, stackPos: 1, count: 3, item: { id: 50, count: 3 } };
  const lying: { now: FloorItem | null } = { now: item };
  const root = new Container();
  const moveFloorItem = vi.fn(() => true), onClose = vi.fn();
  const world = { playerX: 100, playerY: 100, playerZ: 7, onChange: vi.fn() } as unknown as GameWorld;
  const aim = openMoveAim(root, world, { floorItem: () => lying.now, moveFloorItem } as unknown as InteractionsHandle, item, { itemName: 'crate', onClose });
  const press = (input: string, repeat = false) => aim.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
  return { aim, item, lying, root, moveFloorItem, onClose, press, hints: () => aim.el.querySelector('.gp-hints')!.textContent };
}

describe('Move from the tile menu (#807)', () => {
  it('moves to a tile beside the thing, never further', () => {
    const t = setup();
    expect(t.aim.el.textContent).toContain('Move crate where?');
    expect(t.hints()).not.toContain('Move here');
    t.press('activate');
    expect(t.moveFloorItem).not.toHaveBeenCalled(); // Still on its own tile.
    t.press('right'); t.press('right', true); t.press('up');
    expect(t.hints()).toContain('Move here');
    t.press('activate');
    expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 102, y: 99, z: 7 });
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(t.root.children).toHaveLength(0);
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

  it('goes away when somebody else takes the thing', () => {
    const t = setup();
    t.aim.update();
    expect(t.aim.el.isConnected).toBe(true);
    t.lying.now = null;
    t.aim.update();
    expect(t.aim.el.isConnected).toBe(false);
  });
});
