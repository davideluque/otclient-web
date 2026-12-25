// The map for the performance scenes: places of a real map with the converted
// game files (local files only), and a small made-up one for tests.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Look, Mob, SceneItem, SceneMap, SceneTile } from '../../proxy/sceneServer';
import { DatAttr, parseThings, type ThingType } from '../../src/lib/dat';
import { subTypeServerIds } from '../../src/lib/otb';
import { parseOtbmRegion } from '../../src/lib/otbm';
import { readOtb } from './serverFiles';
import type { WebAssetManifest } from './webAssets';

export interface Place { x: number; y: number; z?: number; /** Free tiles to walk on, to either side. */ reach?: number }
export interface SceneWorld {
  map: SceneMap;
  /** A crossing with long streets, and an open field. */
  town: Place; field: Place;
  /** Places to walk where several floors are drawn: between houses, one floor up, in a cave. */
  floors: Record<string, Place>;
  people: Look[]; monsters: { name: string; look: Look }[];
}

/** What PLACES holds. It names places of a map, so it stays outside the repo. */
interface PlacesFile {
  /** The .otbm file; relative paths start at the places file. */
  map: string;
  /** The server's items.otb, where the map's item ids are not the client's own. */
  items?: string;
  town: Place; field: Place; floors?: Record<string, Place>;
}

export const GROUND_FLOOR = 7;
/** More than the player walks and sees around a place, floors above and below included. */
const REGION = 70;
const person = (lookType: number, head: number, body: number, legs: number, feet: number, addons = 0): Look => ({ lookType, head, body, legs, feet, addons });

export async function readWorld(assetDir: string, placesFile: string): Promise<SceneWorld> {
  const { map: mapFile, items: itemsFile, town, field, floors = {} } = JSON.parse(await readFile(placesFile, 'utf8')) as PlacesFile;
  const near = (file: string) => resolve(dirname(placesFile), file);
  const manifest = JSON.parse(await readFile(join(assetDir, 'manifest.json'), 'utf8')) as WebAssetManifest;
  const things = new Map(parseThings(new Uint8Array(await readFile(join(assetDir, manifest.things))).buffer).items.map(t => [t.id, t]));
  const otb = itemsFile ? await readOtb(near(itemsFile)) : null;
  const clientIds = otb && new Map(otb.items.map(item => [item.serverId, item.clientId]));
  const has = (t: ThingType, a: DatAttr) => t.attrs.has(a);
  const rank = (t: ThingType) => has(t, DatAttr.Ground) ? 0 : has(t, DatAttr.GroundBorder) ? 1 : has(t, DatAttr.OnBottom) ? 2 : has(t, DatAttr.OnTop) ? 3 : 4;
  const key = (x: number, y: number, z: number) => (x * 65536 + y) * 16 + z;
  const tiles = new Map<number, SceneTile>();
  const buffer = new Uint8Array(await readFile(near(mapFile))).buffer;
  const read: Place[] = [];
  for (const place of [town, field, ...Object.values(floors)]) {
    const { x: centerX, y: centerY } = place;
    if (read.some(r => Math.max(Math.abs(r.x - centerX), Math.abs(r.y - centerY)) <= REGION / 2)) continue; // Read with the place next to it.
    read.push(place);
    const region = parseOtbmRegion(buffer, { centerX, centerY, radius: REGION }, otb ? { subTypeItemIds: subTypeServerIds(otb) } : {});
    for (const { position: { x, y, z }, items } of region.tiles) {
      const all = items.flatMap(item => { const thing = things.get(clientIds ? clientIds.get(item.id) ?? 0 : item.id); return thing ? [{ thing, count: item.count }] : []; });
      all.sort((a, b) => rank(a.thing) - rank(b.thing));
      const ground = all[0] && has(all[0].thing, DatAttr.Ground) ? all[0].thing.attrs.get(DatAttr.Ground) as number : 0;
      tiles.set(key(x, y, z), {
        ground, walkable: ground > 0 && !all.some(({ thing }) => has(thing, DatAttr.NotWalkable)),
        items: all.map(({ thing, count }): SceneItem => ({
          id: thing.id, below: rank(thing) < 4,
          ...((has(thing, DatAttr.Stackable) || has(thing, DatAttr.FluidContainer) || has(thing, DatAttr.Splash)) && { sub: count ?? 1 }),
        })),
      });
    }
  }
  return {
    map: { tile: (x, y, z) => tiles.get(key(x, y, z)) }, town, field, floors,
    people: [person(128, 78, 69, 58, 95), person(136, 113, 120, 114, 115, 1), person(151, 114, 39, 58, 114, 3), person(140, 97, 109, 0, 115), person(132, 115, 87, 114, 115, 2), person(129, 10, 30, 50, 70, 3), person(130, 0, 94, 94, 0, 1), person(131, 20, 40, 60, 80, 2)],
    monsters: ([['Rat', 21], ['Orc', 5], ['Dragon', 34], ['Demon', 35], ['Wolf', 27], ['Troll', 15], ['Cyclops', 22], ['Giant Spider', 38], ['Skeleton', 33], ['Dragon Lord', 39]] as const).map(([name, lookType]) => ({ name, look: { lookType } })),
  };
}

export function madeUpWorld(): SceneWorld {
  const grass: SceneTile = { items: [{ id: 102, below: true }], walkable: true, ground: 150 };
  return {
    map: { tile: (x, y, z) => z === GROUND_FLOOR && x > 0 && y > 0 && x < 400 && y < 400 ? grass : undefined },
    town: { x: 100, y: 100 }, field: { x: 200, y: 200 }, floors: {},
    people: [person(128, 78, 69, 58, 95)], monsters: [{ name: 'Rat', look: person(128, 0, 0, 0, 0) }],
  };
}

/** `count` creatures on free tiles around a place, nearest first. */
export function crowd(world: SceneWorld, around: Place, count: number, kind: 'people' | 'monsters', reach: { x: number; y: number }, firstId = 0x40000100): Mob[] {
  const spots: Place[] = [];
  for (let dy = -reach.y; dy <= reach.y; dy++) for (let dx = -reach.x; dx <= reach.x; dx++) {
    if (dy && (dx + dy) % 2 === 0 && world.map.tile(around.x + dx, around.y + dy, around.z ?? GROUND_FLOOR)?.walkable) spots.push({ x: around.x + dx, y: around.y + dy });
  }
  // Spread over the whole area, in the same order every time.
  const stride = Math.max(1, Math.floor(spots.length / count));
  return Array.from({ length: Math.min(count, spots.length) }, (_, i) => {
    const spot = spots[i * stride], kinds = world.monsters[i % world.monsters.length];
    return {
      id: firstId + i, ...(kind === 'people' ? { name: 'Citizen ' + (i + 1), look: world.people[i % world.people.length] } : kinds),
      ...spot, dir: 2, speed: 150 + i % 5 * 40, health: 100, nextAt: 0, home: { ...spot, reach: 3 },
    };
  });
}
