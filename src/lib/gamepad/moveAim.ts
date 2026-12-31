import type { Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import type { GameWorld } from '../GameWorld';
import { pushPosition, sameTile } from '../jamera/push';
import type { FloorThing, InteractionsHandle } from '../jamera/interactions';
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
export function openMoveAim(root: Container, world: GameWorld, interactions: InteractionsHandle, item: FloorThing, options: {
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
  const push = 'creatureId' in item ? item : null;
  const packable = 'item' in item && item.canPickUp;
  what.textContent = (push ? 'Push ' : 'Move ') + (options.itemName ?? 'item') + ' where?';
  const hints = document.createElement('p');
  hints.className = 'gp-hints';
  el.append(list, what, hints);
  const ring = createAimRing(push ? 'Push target' : 'Move target');
  root.addChild(ring);
  const from = item.position;
  let tile = push ? { x: from.x + Math.sign(from.x - world.playerX), y: from.y + Math.sign(from.y - world.playerY), z: from.z } : from;
  if (push) interactions.pushes.aim(push);
  let closed = false;
  const chosen = () => tile.x !== from.x || tile.y !== from.y;

  function free() {
    const reach = options.reach();
    return push ? interactions.pushes.targets(push).filter(p => sameTile(p, visibleAimTile(world, reach, p))) : [];
  }
  function drawHints(): void {
    showHints(hints, buttonName, [
      ...(chosen() ? [[['cross'], push ? 'Push' : 'Move here'] as const] : []),
      ...(packable ? [[['square'], 'To backpack'] as const] : []), [['circle'], 'Cancel'],
    ]);
  }
  function draw(): void {
    if (push) {
      const tiles = free();
      tile = tiles.find(p => sameTile(p, tile)) ?? tiles[0] ?? from;
      ring.visible = chosen();
    } else tile = visibleAimTile(world, options.reach(), tile);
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
      if (push) {
        // Skip the centre and occupied places. Prefer the closest tile in the requested direction.
        const ahead = free().filter(p => (p.x - tile.x) * step[0] + (p.y - tile.y) * step[1] > 0);
        const distance = (p: typeof tile) => Math.hypot(p.x - tile.x, p.y - tile.y);
        tile = ahead.sort((a, b) => distance(a) - distance(b))[0] ?? tile;
      } else tile = { x: tile.x + step[0], y: tile.y + step[1], z: from.z };
      draw();
      return true;
    }
    if (input === 'back') { close(); return true; }
    const place = input === 'activate' || input === 'Enter', pack = input === 'square';
    if (!place && !pack) return false;
    if (repeat || place && !chosen() || pack && !packable) return true;
    // As with a mouse drag, the server decides how far this item can be thrown.
    if ('creatureId' in item) {
      if (free().some(p => sameTile(p, tile)) && !interactions.pushes.push(item, tile)) interactions.tooLate();
    } else if (!interactions.moveFloorItem(item, pack ? inventorySlotPosition(PLAYER_BACKPACK_SLOT) : tile)) interactions.tooLate();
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
    if (push) interactions.pushes.aim(null);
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
      if ('creatureId' in item ? !pushPosition(world, item) : interactions.floorItem(from)?.item !== item.item) close();
      else draw();
    },
  };
}
