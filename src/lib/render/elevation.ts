import { DatAttr, type ThingType } from '../dat';

/** Things never stand further up and to the left than this, in pixels, however high the pile below them. */
export const MAX_ELEVATION = 24;

/** How far whatever comes next on the pile moves, once `thing` lies on it. */
export function raise(elevation: number, thing: ThingType | undefined): number {
  const own = thing?.attrs.has(DatAttr.OnTop) ? undefined : thing?.attrs.get(DatAttr.Elevation);
  return typeof own === 'number' ? Math.min(elevation + own, MAX_ELEVATION) : elevation;
}

export interface PixelDisplacement {
  x: number;
  y: number;
}

const ZERO_DISPLACEMENT: PixelDisplacement = { x: 0, y: 0 };

/**
 * Pixel offset from .dat that shifts a sprite so its visible body sits on
 * the tile origin: Tibia 7.6 creatures typically declare (8, 8) — without
 * subtracting it the citizen renders down-and-right — and walls/door
 * frames use it to sit flush against the tile edge. Missing → (0, 0).
 */
export function readPixelDisplacement(thingType: ThingType): PixelDisplacement {
  const displacement = thingType.attrs.get(DatAttr.Displacement);
  if (isPixelDisplacement(displacement)) {
    return displacement;
  }
  return ZERO_DISPLACEMENT;
}

function isPixelDisplacement(value: unknown): value is PixelDisplacement {
  return (
    typeof value === 'object'
    && value !== null
    && 'x' in value
    && 'y' in value
    && typeof value.x === 'number'
    && typeof value.y === 'number'
  );
}
