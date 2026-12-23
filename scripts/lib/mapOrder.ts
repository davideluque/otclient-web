// Orders the items of a map so that things seen together end up on the same
// sprite sheets: what is common everywhere first, the rest area by area.

export interface MapTileItems { x: number; y: number; z: number; clientIds: number[] }

const AREA_SHIFT = 4; // 16x16 tiles, about one screen

/** Interleave the bits of x and y, so nearby areas get nearby numbers. */
function morton(x: number, y: number): number {
  let key = 0;
  for (let bit = 0; bit < 12; bit++) key += (((x >> bit) & 1) + ((y >> bit) & 1) * 2) * 4 ** bit;
  return key;
}

/** Share of all areas an item has to be in to count as common. */
export const COMMON_SHARE = 0.04;

/** Client ids in sheet order. `size` is how many sprites an item brings. */
export function orderByMap(
  tiles: readonly MapTileItems[], size: (clientId: number) => number, commonShare = COMMON_SHARE,
): number[] {
  const areas = new Map<number, Set<number>>();
  for (const { x, y, z, clientIds } of tiles) {
    // Surface and underground are never on screen together.
    const key = morton(x >> AREA_SHIFT, y >> AREA_SHIFT) + (z > 7 ? 4 ** 12 : 0);
    let area = areas.get(key);
    if (!area) areas.set(key, area = new Set());
    for (const id of clientIds) area.add(id);
  }
  const seenIn = new Map<number, number>();
  for (const area of areas.values()) for (const id of area) seenIn.set(id, (seenIn.get(id) ?? 0) + 1);

  // Common items by areas per sprite, so small ground tiles beat large animated objects.
  const weight = (id: number) => seenIn.get(id)! / Math.max(1, size(id));
  const common = [...seenIn.keys()].filter((id) => seenIn.get(id)! >= areas.size * commonShare)
    .sort((a, b) => weight(b) - weight(a) || a - b);
  const order = new Set(common);
  for (const [, area] of [...areas].sort(([a], [b]) => a - b)) {
    [...area].sort((a, b) => a - b).forEach((id) => order.add(id));
  }
  return [...order];
}
