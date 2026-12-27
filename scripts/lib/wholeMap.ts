// The server's map as colours only, one file per floor (#957): no creatures, no things, no names.
import { mapColour, minimapIndexToRgb } from '../../src/lib/mapColours';
import { DatAttr, type ThingType } from '../../src/lib/dat';
import { parseOtbm, type OtbmItem } from '../../src/lib/otbm';
import { packFloor, PART_SIDE as SIDE, WHOLE_MAP, WHOLE_MAP_FORMAT, type FloorPart, type WholeMapFile } from '../../src/lib/wholeMap';
import { contentHash, encodePalettePng } from './webAssets';

/** The palette of the pictures: the 216 colours of the map, and one see-through place for "nothing here". */
const NOTHING = 216;
const PALETTE = Uint8Array.from([...Array(NOTHING).keys(), 0].flatMap(index => { const rgb = minimapIndexToRgb(index); return [rgb >> 16, rgb >> 8 & 255, rgb & 255]; }));
/** Fewer tiles with a ground than this, and the numbers in the map are not the numbers of these graphics. */
const LEAST_GROUND = .8;
/** Half a GB while the command runs. The largest known maps have less than a tenth of these parts. */
const MAX_PARTS = 8192;

export interface MapSource {
  map: ArrayBuffer;
  /** The items of the graphics, by their number. */
  things: ReadonlyMap<number, ThingType>;
  /** From items.otb, where the numbers in the map are the server's own. */
  otb?: { clientIds: ReadonlyMap<number, number>; subTypeItemIds: ReadonlySet<number> };
}

/** The upper thing with a colour, as the client finds it on a tile the server sends (minimapBinding.ts). */
function tileColour(items: readonly OtbmItem[], thingOf: (id: number) => ThingType | undefined): number {
  let best = -Infinity, colour = 0;
  items.forEach(({ id }, i) => {
    const thing = thingOf(id), own = mapColour(thing);
    if (own === null) return;
    const has = (attr: DatAttr) => thing!.attrs.has(attr);
    const layer = has(DatAttr.Ground) ? 0 : has(DatAttr.GroundBorder) ? 1 : has(DatAttr.OnBottom) ? 2 : has(DatAttr.OnTop) ? 3 : 4;
    // Loose things lie the other way round: the first one is at the end of the tile.
    const place = layer * 1000 + (layer === 4 ? -i : i);
    if (place > best) { best = place; colour = own; }
  });
  return colour;
}

export async function makeWholeMap({ map, things, otb }: MapSource, emit: (name: string, bytes: Uint8Array | string) => Promise<void>): Promise<WholeMapFile> {
  const thingOf = (id: number) => things.get(otb ? otb.clientIds.get(id) ?? 0 : id);
  const floors = new Map<number, Map<number, Uint8Array>>();
  let tiles = 0, grounds = 0, parts = 0;
  parseOtbm(map, {
    subTypeItemIds: otb?.subTypeItemIds,
    onTile({ position: { x, y, z }, items }) {
      if (!items.length) return;
      if (x > 0xffff || y > 0xffff || z > 15) throw new Error(`This map has a tile at ${x}, ${y}, ${z}, where there is no place for one.`);
      tiles++;
      if (items.some(({ id }) => thingOf(id)?.attrs.has(DatAttr.Ground))) grounds++;
      let floor = floors.get(z);
      if (!floor) floors.set(z, floor = new Map());
      const key = (y >> 8) * SIDE + (x >> 8);
      let cells = floor.get(key);
      if (!cells) {
        if (++parts > MAX_PARTS) throw new Error('The tiles of this map lie too far apart.');
        floor.set(key, cells = new Uint8Array(SIDE * SIDE).fill(NOTHING));
      }
      cells[(y & 255) * SIDE + (x & 255)] = tileColour(items, thingOf);
    },
  });
  if (!tiles) throw new Error('This map has no tiles.');
  if (grounds < tiles * LEAST_GROUND) {
    throw new Error(`Only ${Math.round(grounds / tiles * 100)}% of the tiles have a ground in these graphics. ${otb ? 'Do the map, items.otb and the graphics belong together?' : 'The map may use numbers of its own: give its items.otb too.'}`);
  }
  const index: WholeMapFile = { format: WHOLE_MAP_FORMAT, floors: [] };
  for (const [z, chunks] of [...floors].sort(([a], [b]) => a - b)) {
    const pictures: FloorPart[] = [];
    for (const [key, cells] of [...chunks].sort(([a], [b]) => a - b)) pictures.push({ column: key % SIDE, row: Math.floor(key / SIDE), png: await encodePalettePng(SIDE, SIDE, cells, PALETTE, NOTHING) });
    const bytes = packFloor(pictures), file = `whole-map-${z}-${contentHash(bytes)}.bin`;
    await emit(file, bytes);
    index.floors.push({ z, file });
  }
  await emit(WHOLE_MAP, JSON.stringify(index)); // Last: it never names a file that is not there.
  return index;
}
