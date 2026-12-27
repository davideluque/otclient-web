import { DatAttr, type ThingType } from './dat';

/** Item-data pattern, or undefined for an item whose pattern follows the ground coordinates. */
export function itemPattern(thing: ThingType, quantity?: number): number | undefined {
  if (quantity === undefined) return undefined;
  if (thing.fluidPatterns) return thing.fluidPatterns[quantity] ?? 0;
  if (thing.attrs.has(DatAttr.FluidContainer) || thing.attrs.has(DatAttr.Splash)) return quantity % 8;
  if (thing.attrs.has(DatAttr.Stackable) && thing.frameGroup.numPatternX === 4 && thing.frameGroup.numPatternY === 2) {
    if (quantity <= 4) return Math.max(0, quantity - 1);
    if (quantity < 10) return 4;
    if (quantity < 25) return 5;
    if (quantity < 50) return 6;
    return 7;
  }
  return undefined;
}
