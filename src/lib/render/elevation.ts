import { DatAttr, type ThingType } from '../dat';

/** Things never stand further up and to the left than this, in pixels, however high the pile below them. */
export const MAX_ELEVATION = 24;

/** How far whatever comes next on the pile moves, once `thing` lies on it. */
export function raise(elevation: number, thing: ThingType | undefined): number {
  const own = thing?.attrs.has(DatAttr.OnTop) ? undefined : thing?.attrs.get(DatAttr.Elevation);
  return typeof own === 'number' ? Math.min(elevation + own, MAX_ELEVATION) : elevation;
}
