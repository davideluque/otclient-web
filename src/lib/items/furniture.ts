import { DatAttr } from '../dat';

/**
 * A container that is part of the room: a depot locker, a chest, a drawer.
 * It stands in the way and nobody carries it off. Bodies and bags lie on the
 * floor and can be walked over, and a box that blocks the way can be carried.
 * Opening furniture is fine; emptying it in one go is not offered (#759).
 */
export function isFurniture(attrs: ReadonlyMap<number, unknown> | undefined): boolean {
  return !!attrs && attrs.has(DatAttr.Container) && attrs.has(DatAttr.NotWalkable) && !attrs.has(DatAttr.Pickupable);
}
