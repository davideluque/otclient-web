import { resolveClientVersion } from './clientVersion';
import { DatAttr, type DatFile } from './dat';
import { PROFILE_INFO } from './net/profiles';

/**
 * Items the server knows as a pile and the asset set does not. The server
 * writes an amount with them, so reading them as single things would shift
 * everything after them in the packet.
 */
export function withServerPiles(dat: DatFile): DatFile {
  const piles = new Set(PROFILE_INFO[resolveClientVersion().profileVersion].alsoStackable);
  for (const thing of dat.items) if (piles.has(thing.id)) thing.attrs.set(DatAttr.Stackable, true);
  return dat;
}
