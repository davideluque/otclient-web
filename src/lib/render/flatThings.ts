/**
 * What lies flat on the floor (#851).
 *
 * Tiles are painted row by row, so the picture of a thing may reach over the tiles above and to
 * the left of its own. For something that stands, like a tree, that is right: it hides who is
 * behind it. A carpet, a pool or a body lies on the floor: whoever stands on the tiles it
 * reaches over stands on it, never under it.
 */
import { DatAttr, type ThingType } from '../dat';

/** Ground, ground borders (carpets among them), pools and lying bodies. */
export function liesFlat({ attrs }: ThingType): boolean {
  return attrs.has(DatAttr.Ground) || attrs.has(DatAttr.GroundBorder) || attrs.has(DatAttr.Splash) || attrs.has(DatAttr.LyingCorpse);
}

/** Ground nobody walks on whose picture is larger than its tile: rock that hides what is behind it. */
export function risesUp({ attrs, frameGroup }: ThingType): boolean {
  return attrs.has(DatAttr.Ground) && attrs.has(DatAttr.NotWalkable) && (frameGroup.width > 1 || frameGroup.height > 1);
}
