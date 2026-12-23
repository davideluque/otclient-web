// A creature's picture in one pose, drawn once on the CPU into one small
// texture: mount, outfit, addons and colours together. Each creature is then
// a single sprite, and only poses that were really shown take GPU memory.

import type { FrameGroup, ThingType } from '../dat';
import { tintOutfitSprite, type OutfitColorIndices } from '../outfitTint';
import { readPixelDisplacement, spriteIndex } from '../tileRenderer';

const CELL = 32;

export interface CreatureLook extends OutfitColorIndices {
  lookType: number;
  /** Bit 0 and bit 1 switch the two addons on. */
  addons?: number;
  /** lookType of the mount, 0 for none. */
  mount?: number;
}

/** 0 stands; n > 0 is walking phase n - 1. */
export type PoseStep = number;

/** New walking pose every so many ms: an eight-step stride takes 0.8 s. */
export const WALK_STEP_MS = 100;

/** Steps of a stride. Without a walking group phase 0 is the standing pose. */
export function walkStepCount(thing: ThingType): number {
  return thing.walkGroup ? thing.walkGroup.animationPhases : Math.max(1, thing.frameGroup.animationPhases - 1);
}

export function lookKey(look: CreatureLook): string {
  return `${look.lookType}:${look.addons ?? 0}:${look.mount ?? 0}:${look.head}:${look.body}:${look.legs}:${look.feet}`;
}

interface CellRef { sprite: number; x: number; y: number }
/** Cells painted together. `mask` says which parts take the outfit colours. */
interface Pass { base: CellRef[]; mask: CellRef[] }

export interface PosePlan {
  /** Size in pixels; the bottom right cell is the creature's tile. */
  width: number;
  height: number;
  /** Pixels to move the picture up and left of the tile. */
  displacement: { x: number; y: number };
  passes: Pass[];
  sprites: number[];
}

function groupFor(thing: ThingType, step: PoseStep): { group: FrameGroup; phase: number } {
  if (step > 0 && thing.walkGroup) return { group: thing.walkGroup, phase: (step - 1) % thing.walkGroup.animationPhases };
  const { frameGroup } = thing;
  return { group: frameGroup, phase: Math.min(step, frameGroup.animationPhases - 1) };
}

/** Which cells make up the pose, back to front. */
export function planPose(
  look: CreatureLook, direction: number, step: PoseStep, creatures: ReadonlyMap<number, ThingType>,
): PosePlan | null {
  const rider = creatures.get(look.lookType);
  if (!rider) return null;
  const mount = look.mount ? creatures.get(look.mount) : undefined;
  // A rider sits where the mount stands: both use the mount's displacement.
  const displacement = readPixelDisplacement(mount ?? rider);
  const layers: Array<{ thing: ThingType; patternY: number; patternZ: number }> = [];
  if (mount) layers.push({ thing: mount, patternY: 0, patternZ: 0 });
  const patternsY = rider.frameGroup.numPatternY;
  for (let y = 0; y < patternsY; y++) {
    if (y > 0 && !((look.addons ?? 0) & (1 << (y - 1)))) continue;
    layers.push({ thing: rider, patternY: y, patternZ: mount ? 1 : 0 });
  }

  // Room for the largest layer; pictures grow up and left of the tile.
  let left = 0, up = 0;
  for (const { thing } of layers) {
    const { group } = groupFor(thing, step);
    left = Math.max(left, (group.width - 1) * CELL);
    up = Math.max(up, (group.height - 1) * CELL);
  }

  const sprites = new Set<number>();
  const passes: Pass[] = [];
  for (const { thing, patternY, patternZ } of layers) {
    const { group, phase } = groupFor(thing, step);
    const patX = Math.max(0, Math.min(direction, group.numPatternX - 1));
    const patY = Math.min(patternY, group.numPatternY - 1);
    const patZ = Math.min(patternZ, group.numPatternZ - 1);
    const cells = (layer: number): CellRef[] => {
      const list: CellRef[] = [];
      for (let h = 0; h < group.height; h++) for (let w = 0; w < group.width; w++) {
        const sprite = group.spriteIds[spriteIndex(group, phase, patX, patZ * group.numPatternY + patY, layer, h, w)];
        if (!sprite) continue;
        sprites.add(sprite);
        list.push({ sprite, x: left - w * CELL, y: up - h * CELL });
      }
      return list;
    };
    const base = cells(0);
    if (base.length > 0) passes.push({ base, mask: group.layers > 1 ? cells(1) : [] });
  }
  return {
    width: left + CELL, height: up + CELL,
    displacement: { x: displacement.x + left, y: displacement.y + up }, passes, sprites: [...sprites],
  };
}

/** Draws cells into a cleared width x height area and reads it back as straight (not premultiplied) RGBA. */
export type CellReader = (cells: readonly CellRef[], width: number, height: number) => Uint8Array;

export function paintPose(plan: PosePlan, colors: OutfitColorIndices, read: CellReader): Uint8Array {
  const { width, height, passes } = plan;
  let out: Uint8Array | null = null;
  for (const { base, mask } of passes) {
    let pixels = read(base, width, height);
    if (mask.length > 0) pixels = tintOutfitSprite(pixels, read(mask, width, height), colors);
    if (out) blendOver(out, pixels);
    else out = pixels;
  }
  return out ?? new Uint8Array(width * height * 4);
}

/** Source-over on straight RGBA. */
function blendOver(under: Uint8Array, over: Uint8Array): void {
  for (let i = 0; i < over.length; i += 4) {
    const a = over[i + 3];
    if (a === 0) continue;
    const behind = under[i + 3] * (255 - a) / 255;
    const total = a + behind;
    for (let c = i; c < i + 3; c++) under[c] = Math.round((over[c] * a + under[c] * behind) / total);
    under[i + 3] = Math.round(total);
  }
}
