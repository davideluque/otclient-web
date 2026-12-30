import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import type { GameWorld } from '../GameWorld';
import { thumbnailPainted } from '../itemThumbnail';
import type { InteractionsHandle } from '../jamera/interactions';
import type { WirePosition } from '../net/common/types';
import { onPageBack, redrawPicture } from '../pageBack';
import { showHints, type PadInputDetail } from '../ui/gamePanel';
import { Direction } from '../player';
import { buttonName, onFamilyChange } from './buttonNames';

export interface UseWithAim {
  readonly el: HTMLElement;
  /** Once per frame: the ring follows a creature, and the panel goes when nothing is armed any more. */
  update(): void;
  close(): void;
}

export interface DropAim {
  label: string;
  thumb: HTMLCanvasElement | null;
  amount: number;
  /** A tile confirms the drop, null goes back to the inventory. */
  done(tile: WirePosition | null): void;
}

/** One picture in map coordinates, so it travels and scales with the ring. */
function dropPicture({ thumb, amount }: DropAim): Sprite | null {
  if (!thumb) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const sprite = new Sprite(Texture.from(canvas));
  sprite.width = sprite.height = TILE_SIZE;
  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(thumb, 12, 4, 72, 72);
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#120c08';
    ctx.fillRect(23, 66, 50, 26);
    ctx.fillStyle = 'white';
    ctx.fillText(String(amount), 48, 87);
    sprite.texture.source.update();
  };
  draw();
  thumbnailPainted.set(thumb, draw);
  const stop = onPageBack(() => redrawPicture(thumb));
  sprite.once('destroyed', () => { stop(); thumbnailPainted.delete(thumb); });
  return sprite;
}

/** Tiles from the centre of the player's tile to the edges of the screen. */
export interface Reach { left: number; right: number; top: number; bottom: number }

/** The nearest tile that is on the screen as a whole. */
export function visibleAimTile(world: GameWorld, { left, right, top, bottom }: Reach, p: WirePosition): WirePosition {
  const clamp = (value: number, before: number, after: number) => Math.max(-Math.max(0, Math.floor(before - .5)), Math.min(Math.max(0, Math.floor(after - .5)), value));
  return { x: world.playerX + clamp(p.x - world.playerX, left, right), y: world.playerY + clamp(p.y - world.playerY, top, bottom), z: world.playerZ };
}

export function createAimRing(label: string): Graphics {
  const ring = new Graphics();
  ring.label = label;
  ring.rect(1, 1, TILE_SIZE - 2, TILE_SIZE - 2).stroke({ width: 3, color: 0x000000, alpha: 0.5 });
  ring.rect(1, 1, TILE_SIZE - 2, TILE_SIZE - 2).stroke({ width: 1.5, color: 0x6ab0f3 });
  return ring;
}

/**
 * "Use with…" on a controller (#749): the D-pad moves a ring over the tiles,
 * L1 / R1 jump between you and the creatures around, ✕ uses the armed item
 * there and ○ puts it away. It starts on the likeliest target.
 */
export function openUseWithAim(root: Container, world: GameWorld, interactions: InteractionsHandle, options: {
  drop?: DropAim; startOnSelf?: boolean; valid?: (() => boolean) | null;
  itemName: string | null; targetId: number; facing: number | null; reach(): Reach; onClose(): void;
}): UseWithAim {
  const el = document.createElement('section');
  el.className = 'gp-panel use-with-aim';
  el.dataset.padInput = '';
  el.setAttribute('role', 'dialog');
  const what = document.createElement('p');
  what.className = 'aim-what';
  const hints = document.createElement('p');
  hints.className = 'gp-hints';
  el.append(what, hints);
  const { drop } = options;
  const ring = new Container();
  ring.addChild(createAimRing(drop ? 'Drop target' : 'Use with target'));
  const picture = drop && dropPicture(drop);
  if (picture) ring.addChild(picture);
  root.addChild(ring);

  let closed = false;
  let creatureId: number | null = null;
  let tile: WirePosition = { x: world.playerX, y: world.playerY, z: world.playerZ };
  const self = world.playerCreatureId;
  const onScreen = (p: WirePosition) => visibleAimTile(world, options.reach(), p);
  const near = (p: WirePosition) => { const seen = onScreen(p); return p.z === seen.z && p.x === seen.x && p.y === seen.y; };
  /** You first, then the creatures around from near to far. */
  const creatures = () => world.getAllCreatures().filter(c => c.id === self || near(c))
    .sort((a, b) => Number(b.id === self) - Number(a.id === self)
      || Math.hypot(a.x - world.playerX, a.y - world.playerY) - Math.hypot(b.x - world.playerX, b.y - world.playerY) || a.id - b.id);
  const target = options.targetId ? world.getCreature(options.targetId) : undefined;
  if (drop || options.startOnSelf || /potion|healing|vial/i.test(options.itemName ?? '')) creatureId = self;
  else if (target && near(target)) creatureId = target.id;
  else {
    const [dx, dy] = { [Direction.North]: [0, -1], [Direction.East]: [1, 0], [Direction.South]: [0, 1], [Direction.West]: [-1, 0] }[(options.facing ?? Direction.South) as Direction] ?? [0, 1];
    tile = { x: tile.x + dx, y: tile.y + dy, z: tile.z };
  }

  function draw(): void {
    const creature = creatureId === null ? undefined : world.getCreature(creatureId);
    if (creatureId !== null && (!creature || !near(creature))) creatureId = null;
    else if (creature) tile = { x: creature.x, y: creature.y, z: creature.z };
    tile = onScreen(tile);
    if (ring.x !== tile.x * TILE_SIZE || ring.y !== tile.y * TILE_SIZE) {
      ring.position.set(tile.x * TILE_SIZE, tile.y * TILE_SIZE);
      world.onChange?.();
    }
    // The line stands at the bottom, unless the ring is there.
    el.classList.toggle('above', tile.y - world.playerY >= 2);
    const on = creatureId === self ? 'yourself' : creatureId !== null && creature ? creature.name : 'this spot';
    const line = drop?.label ?? 'Use ' + (options.itemName ?? 'item') + ' on ' + on;
    if (what.textContent !== line) what.textContent = line;
  }
  function drawHints(): void {
    showHints(hints, buttonName, drop ? [[['cross'], 'Drop here'], [['circle'], 'Back']] : [[['cross'], 'Use'], [['l1', 'r1'], 'Next target'], [['circle'], 'Cancel']]);
  }
  function move(dx: number, dy: number): void {
    creatureId = null;
    tile = { x: tile.x + dx, y: tile.y + dy, z: tile.z };
    draw();
  }
  function cycle(by: 1 | -1): void {
    if (drop) return;
    const ids = creatures().map(c => c.id);
    if (!ids.length) return;
    const at = creatureId === null ? (by > 0 ? -1 : 0) : ids.indexOf(creatureId);
    creatureId = ids[(at + by + ids.length) % ids.length];
    draw();
  }
  function fire(): void {
    if (drop) { close(tile); return; }
    if (options.valid && !options.valid()) { close(); return; }
    if (creatureId === null) interactions.useWithTile(tile);
    else if (creatureId === self) interactions.useWithCreature(self);
    else interactions.useWithBattleTarget(creatureId);
    close();
  }
  function act(input: string): boolean {
    if (closed) return false;
    switch (input) {
      case 'up': case 'ArrowUp': move(0, -1); return true;
      case 'down': case 'ArrowDown': move(0, 1); return true;
      case 'left': case 'ArrowLeft': move(-1, 0); return true;
      case 'right': case 'ArrowRight': move(1, 0); return true;
      case 'l1': cycle(-1); return true;
      case 'r1': cycle(1); return true;
      case 'activate': case 'Enter': fire(); return true;
      case 'back': close(); return true;
      default: return false;
    }
  }
  el.addEventListener('pad-input', event => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    if (repeat && input === 'activate' || act(input)) event.preventDefault();
  });
  const list = document.createElement('div');
  list.tabIndex = 0;
  list.dataset.gpList = '';
  list.className = 'aim-focus';
  list.addEventListener('keydown', event => {
    if (event.repeat && event.key === 'Enter' || act(event.key)) { event.preventDefault(); event.stopPropagation(); }
  });
  el.prepend(list);

  function close(destination: WirePosition | null = null): void {
    if (closed) return;
    closed = true;
    if (!drop) interactions.cancelUseWith();
    stopNames();
    picture?.destroy({ texture: true, textureSource: true });
    ring.destroy({ children: true });
    world.onChange?.();
    el.remove();
    document.documentElement.classList.remove('use-with-aiming');
    options.onClose();
    drop?.done(destination);
  }
  const stopNames = onFamilyChange(drawHints);
  document.documentElement.classList.add('use-with-aiming'); // Hides the pointer's own hint.
  document.body.appendChild(el);
  draw();
  drawHints();
  list.focus({ preventScroll: true });
  return { el, update() { if (!closed) { if (drop || interactions.useWithArmed) draw(); else close(); } }, close };
}
