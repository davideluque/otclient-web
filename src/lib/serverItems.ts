import { resolveClientVersion } from './clientVersion';
import { DatAttr, type DatFile } from './dat';
import { fluidPatternsOf } from './net/createProtocol';
import { PROFILE_INFO } from './net/profiles';

/** Where the items of this page's server differ from the asset set. The lists are in net/profiles.ts. */
export function withServerItems(dat: DatFile): DatFile {
  const version = resolveClientVersion().profileVersion, fluidPatterns = fluidPatternsOf(version);
  const { alsoStackable = [], withoutPicture = [] } = PROFILE_INFO[version];
  for (const thing of dat.items) {
    if (alsoStackable.includes(thing.id)) thing.attrs.set(DatAttr.Stackable, true);
    if (fluidPatterns && (thing.attrs.has(DatAttr.Splash) || thing.attrs.has(DatAttr.FluidContainer))) {
      thing.fluidPatterns = fluidPatterns;
    }
  }
  // Unknown to the set, they get its placeholder.
  return withoutPicture.length === 0 ? dat : { ...dat, items: dat.items.filter(thing => !withoutPicture.includes(thing.id)) };
}

interface UsableItems { useableIds: Set<number>; itemNames?: ReadonlyMap<number, string> }
/** What can be used on this page's server beyond what the asset set says. */
export function withServerUses<T extends UsableItems>(known: T): T {
  const { beds = [] } = PROFILE_INFO[resolveClientVersion().profileVersion];
  if (beds.length === 0) return known;
  const useableIds = new Set(known.useableIds), itemNames = new Map(known.itemNames);
  for (const [first, last] of beds) {
    for (let id = first; id <= last; id++) {
      useableIds.add(id);
      if (!itemNames.has(id)) itemNames.set(id, 'bed');
    }
  }
  return { ...known, useableIds, itemNames };
}

/** The quivers of this server; none where arrows lie in the ammunition slot. */
export function serverQuivers(): readonly number[] {
  return PROFILE_INFO[resolveClientVersion().profileVersion].quivers ?? [];
}

/** Arrows and bolts of this server that its asset set does not mark as such. */
export function serverAmmunition(): readonly number[] {
  return PROFILE_INFO[resolveClientVersion().profileVersion].ammunition ?? [];
}
