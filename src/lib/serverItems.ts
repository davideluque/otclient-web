import { resolveClientVersion } from './clientVersion';
import { DatAttr, type DatFile } from './dat';
import { PROFILE_INFO } from './net/profiles';

/** Where the items of this page's server differ from the asset set. Both lists are in net/profiles.ts. */
export function withServerItems(dat: DatFile): DatFile {
  const { alsoStackable = [], withoutPicture = [] } = PROFILE_INFO[resolveClientVersion().profileVersion];
  for (const thing of dat.items) if (alsoStackable.includes(thing.id)) thing.attrs.set(DatAttr.Stackable, true);
  // Unknown to the set, they get its placeholder.
  return withoutPicture.length === 0 ? dat : { ...dat, items: dat.items.filter(thing => !withoutPicture.includes(thing.id)) };
}
