import type { Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import type { GameWorld } from '../GameWorld';
import type { FloorItem, InteractionsHandle } from '../jamera/interactions';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { showHints, type PadInputDetail } from '../ui/gamePanel';
import { buttonName, onFamilyChange } from './buttonNames';
import { createAimRing } from './useWithAim';

const steps: Record<string, readonly [number, number]> = {
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};

/**
 * "Move" from the tile menu (#807): the D-pad picks one of the tiles around
 * the thing, ✕ moves it there, □ puts it in the backpack and ○ leaves it.
 */
export function openMoveAim(root: Container, world: GameWorld, interactions: InteractionsHandle, item: FloorItem, options: {
  itemName: string | null; onClose(): void;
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
  let dx = 0, dy = 0;
  let closed = false;
  const chosen = () => dx !== 0 || dy !== 0;

  function draw(): void {
    ring.position.set((from.x + dx) * TILE_SIZE, (from.y + dy) * TILE_SIZE);
    // The line stands at the bottom, unless the ring is there.
    el.classList.toggle('above', from.y + dy - world.playerY >= 2);
    showHints(hints, buttonName, [...(chosen() ? [[['cross'], 'Move here'] as const] : []), [['square'], 'To backpack'], [['circle'], 'Cancel']]);
    world.onChange?.();
  }
  function act(input: string, repeat: boolean): boolean {
    const step = steps[input];
    if (step) {
      dx = Math.max(-1, Math.min(1, dx + step[0]));
      dy = Math.max(-1, Math.min(1, dy + step[1]));
      draw();
      return true;
    }
    if (input === 'back') { close(); return true; }
    const place = input === 'activate' || input === 'Enter', pack = input === 'square';
    if (!place && !pack) return false;
    if (repeat || place && !chosen()) return true;
    interactions.moveFloorItem(item, pack ? inventorySlotPosition(PLAYER_BACKPACK_SLOT) : { x: from.x + dx, y: from.y + dy, z: from.z });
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
  const stopNames = onFamilyChange(draw);
  document.body.appendChild(el);
  draw();
  list.focus({ preventScroll: true });
  return {
    el, close,
    /** Once per frame: somebody took the thing, or the player walked off. */
    update() { if (!closed && interactions.floorItem(from)?.item !== item.item) close(); },
  };
}
