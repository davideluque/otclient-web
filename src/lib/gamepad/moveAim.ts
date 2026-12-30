import type { Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import type { GameWorld } from '../GameWorld';
import type { FloorItem, InteractionsHandle } from '../jamera/interactions';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { showHints, type PadInputDetail } from '../ui/gamePanel';
import { buttonName, onFamilyChange } from './buttonNames';
import { createAimRing, visibleAimTile, type Reach } from './useWithAim';

const steps: Record<string, readonly [number, number]> = {
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};

/**
 * "Move" from the tile menu (#807): the D-pad picks a visible tile,
 * ✕ moves it there, □ puts it in the backpack and ○ leaves it.
 */
export function openMoveAim(root: Container, world: GameWorld, interactions: InteractionsHandle, item: FloorItem, options: {
  itemName: string | null; reach(): Reach; onClose(): void;
}) {
  const el = document.createElement('section');
  el.className = 'gp-panel use-with-aim';
  el.dataset.padInput = '';
  el.setAttribute('role', 'dialog');
  const list = document.createElement('div');
  list.tabIndex = 0;
  list.dataset.gpList = '';
  list.className = 'aim-focus';
  const what = document.createElement('p');
  what.className = 'aim-what';
  what.textContent = 'Move ' + (options.itemName ?? 'item') + ' where?';
  const hints = document.createElement('p');
  hints.className = 'gp-hints';
  el.append(list, what, hints);
  const ring = createAimRing('Move target');
  root.addChild(ring);
  const from = item.position;
  let tile = from;
  let closed = false;
  const chosen = () => tile.x !== from.x || tile.y !== from.y;

  function drawHints(): void {
    showHints(hints, buttonName, [...(chosen() ? [[['cross'], 'Move here'] as const] : []), [['square'], 'To backpack'], [['circle'], 'Cancel']]);
  }
  function draw(): void {
    tile = visibleAimTile(world, options.reach(), tile);
    // The line stands at the bottom, unless the ring is there.
    el.classList.toggle('above', tile.y - world.playerY >= 2);
    if (hints.hasChildNodes() && ring.x === tile.x * TILE_SIZE && ring.y === tile.y * TILE_SIZE) return;
    ring.position.set(tile.x * TILE_SIZE, tile.y * TILE_SIZE);
    drawHints();
    world.onChange?.();
  }
  function act(input: string, repeat: boolean): boolean {
    if (closed) return false;
    const step = steps[input];
    if (step) {
      tile = { x: tile.x + step[0], y: tile.y + step[1], z: from.z };
      draw();
      return true;
    }
    if (input === 'back') { close(); return true; }
    const place = input === 'activate' || input === 'Enter', pack = input === 'square';
    if (!place && !pack) return false;
    if (repeat || place && !chosen()) return true;
    // As with a mouse drag, the server decides how far this item can be thrown.
    if (!interactions.moveFloorItem(item, pack ? inventorySlotPosition(PLAYER_BACKPACK_SLOT) : tile)) interactions.tooLate();
    close();
    return true;
  }
  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    if (act(input, repeat)) event.preventDefault();
  });
  list.addEventListener('keydown', event => {
    if (act(event.key, event.repeat)) { event.preventDefault(); event.stopPropagation(); }
  });
  function close(): void {
    if (closed) return;
    closed = true;
    stopNames();
    ring.destroy();
    world.onChange?.();
    el.remove();
    options.onClose();
  }
  const stopNames = onFamilyChange(drawHints);
  document.body.appendChild(el);
  draw();
  list.focus({ preventScroll: true });
  return {
    el, close,
    /** Once per frame: somebody took the thing, or the player walked off. */
    update() {
      if (closed) return;
      if (interactions.floorItem(from)?.item !== item.item) close();
      else draw();
    },
  };
}
