import { DatAttr, type ThingType } from '../dat';
import type { GameWorld } from '../GameWorld';
import type { WirePosition } from '../net/common/types';
import { ensureDragStyles } from './tapFeedback';
import { creatureOnScreen } from './viewport';

export interface Push {
  creatureId: number;
  name: string;
  position: WirePosition;
  lastMoveAt?: number;
}

export function grabCreature(world: GameWorld, id: number): Push | null {
  const creature = world.getCreature(id);
  if (!creature || id === world.playerCreatureId || creature.z !== world.playerZ || !(creature.health > 0)) return null;
  if (!world.canSee(creature) || !creatureOnScreen(world, creature)) return null;
  const { x, y, z, name, lastMoveAt } = creature;
  return { creatureId: id, position: { x, y, z }, name, lastMoveAt };
}

export const sameTile = (a: WirePosition, b: WirePosition) => a.x === b.x && a.y === b.y && a.z === b.z;

/** Even a step away and back ends the grab. The stack, however, can change under the creature. */
export function pushPosition(world: GameWorld, from: Push): WirePosition | null {
  const now = grabCreature(world, from.creatureId);
  return now && sameTile(now.position, from.position) && now.lastMoveAt === from.lastMoveAt && now.name === from.name ? now.position : null;
}

export function pushTiles(world: GameWorld, dat: Map<number, ThingType> | undefined, { x, y, z }: WirePosition): WirePosition[] {
  const free: WirePosition[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const tile = world.getTile(x + dx, y + dy, z);
    if (!tile || tile.creatures.length || !tile.items.some(item => dat?.get(item.id)?.attrs.has(DatAttr.Ground))) continue;
    if (!tile.items.some(item => dat?.get(item.id)?.attrs.has(DatAttr.NotWalkable))) free.push({ x: x + dx, y: y + dy, z });
  }
  return free;
}

export function bindPush(world: GameWorld, dat: Map<number, ThingType> | undefined,
  place: (mark: HTMLElement, at: WirePosition) => void, send: (at: WirePosition, stack: number, to: WirePosition) => boolean) {
  const targets = (from: Push) => pushTiles(world, dat, from.position);
  // Aiming a second push does not end the first one until it is sent.
  let aiming: Push | null = null, pending: Push | null = null, until = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const marks: HTMLElement[] = [];
  function draw() {
    let count = 0;
    const mark = (at: WirePosition, kind: string) => {
      if (!marks.length) ensureDragStyles();
      const el = marks[count++] ??= document.body.appendChild(document.createElement('div'));
      el.className = kind;
      place(el, at);
    };
    if (pending) {
      const { x, y } = pending.position;
      if (!until && Math.max(Math.abs(world.playerX - x), Math.abs(world.playerY - y)) <= 1) until = performance.now() + 3000;
      if (!pushPosition(world, pending) || until && performance.now() >= until) pending = null;
      else mark(pending.position, 'push-pending');
    }
    if (aiming && pushPosition(world, aiming)) for (const tile of targets(aiming)) mark(tile, 'push-target');
    while (marks.length > count) marks.pop()!.remove();
    if (!pending && !aiming) { clearInterval(timer); timer = undefined; }
    else timer ??= setInterval(draw, 100);
  }
  return {
    targets,
    aim(from: Push | null) { aiming = from; draw(); },
    end() { if (pending) { pending = null; draw(); } },
    push(from: Push, to: WirePosition): boolean {
      if (sameTile(from.position, to)) return true;
      const at = pushPosition(world, from);
      if (!at) return false;
      const stack = world.getTile(at.x, at.y, at.z)?.things.findIndex(t => t.kind === 'creature' && t.creature.id === from.creatureId) ?? -1;
      if (stack < 0 || !send(at, stack, to)) return false;
      pending = from;
      until = 0;
      draw();
      return true;
    },
    destroy() { aiming = pending = null; draw(); },
  };
}
