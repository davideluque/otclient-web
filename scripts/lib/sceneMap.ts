// The map for the performance scenes: the server's own town and field with the
// converted game files (local files only), and a small made-up one for tests.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Look, Mob, SceneItem, SceneMap, SceneTile } from '../../proxy/sceneServer';
import { DatAttr, parseThings, type ThingType } from '../../src/lib/dat';
import { subTypeServerIds } from '../../src/lib/otb';
import { parseOtbm } from '../../src/lib/otbm';
import { readOtb } from './serverFiles';
import type { WebAssetManifest } from './webAssets';

export interface Place { x: number; y: number }
export interface SceneWorld {
  map: SceneMap;
  /** A crossing with long streets, and an open field. */
  town: Place; field: Place;
  people: Look[]; monsters: { name: string; look: Look }[];
}

const TOWN: Place = { x: 1000, y: 981 };
const Z = 7;
const person = (lookType: number, head: number, body: number, legs: number, feet: number, addons = 0): Look => ({ lookType, head, body, legs, feet, addons });

const CAST: Pick<SceneWorld, 'people' | 'monsters'> = {
  people: [person(128, 78, 69, 58, 95), person(136, 113, 120, 114, 115, 1), person(151, 114, 39, 58, 114, 3), person(140, 97, 109, 0, 115), person(132, 115, 87, 114, 115, 2), person(129, 10, 30, 50, 70, 3), person(130, 0, 94, 94, 0, 1), person(131, 20, 40, 60, 80, 2)],
  monsters: ([['Rat', 21], ['Orc', 5], ['Dragon', 34], ['Demon', 35], ['Wolf', 27], ['Troll', 15], ['Cyclops', 22], ['Giant Spider', 38], ['Skeleton', 33], ['Dragon Lord', 39]] as const).map(([name, lookType]) => ({ name, look: { lookType } })),
};

export async function realWorld(assetDir: string, serverDir: string): Promise<SceneWorld> {
  const manifest = JSON.parse(await readFile(join(assetDir, 'manifest.json'), 'utf8')) as WebAssetManifest;
  const things = new Map(parseThings(new Uint8Array(await readFile(join(assetDir, manifest.things))).buffer).items.map(t => [t.id, t]));
  const otb = await readOtb(join(serverDir, 'items/items.otb'));
  const clientIds = new Map(otb.items.map(item => [item.serverId, item.clientId]));
  const region = { minX: TOWN.x - 200, maxX: TOWN.x + 200, minY: TOWN.y - 200, maxY: TOWN.y + 200 };
  const parsed = parseOtbm(new Uint8Array(await readFile(join(serverDir, 'world/world.otbm'))).buffer, { subTypeItemIds: subTypeServerIds(otb) });
  const has = (t: ThingType, a: DatAttr) => t.attrs.has(a);
  const key = (x: number, y: number, z: number) => (x * 65536 + y) * 16 + z;
  const tiles = new Map<number, SceneTile>();
  const rank = (t: ThingType) => has(t, DatAttr.Ground) ? 0 : has(t, DatAttr.GroundBorder) ? 1 : has(t, DatAttr.OnBottom) ? 2 : has(t, DatAttr.OnTop) ? 3 : 4;
  for (const { position: { x, y, z }, items } of parsed.tiles) {
    if (z > Z || x < region.minX || x > region.maxX || y < region.minY || y > region.maxY) continue;
    const all = items.flatMap(item => { const thing = things.get(clientIds.get(item.id) ?? 0); return thing ? [{ thing, count: item.count }] : []; });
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
  const map: SceneMap = { tile: (x, y, z) => tiles.get(key(x, y, z)) };
  return {
    map, town: TOWN, field: openField(map, region),
    ...CAST,
  };
}

/** The spot whose screen has the most free tiles with something to look at. */
function openField(map: SceneMap, area: { minX: number; maxX: number; minY: number; maxY: number }): Place {
  let best = { x: 0, y: 0 }, most = -1;
  for (let y = area.minY + 20; y < area.maxY - 20; y += 4) for (let x = area.minX + 20; x < area.maxX - 20; x += 4) {
    if (!map.tile(x, y, Z)?.walkable) continue;
    let free = 0, things = 0;
    for (let dy = -7; dy <= 7; dy++) for (let dx = -10; dx <= 10; dx++) {
      const tile = map.tile(x + dx, y + dy, Z);
      if (tile?.walkable && !map.tile(x + dx - 1, y + dy - 1, Z - 1)) { free++; if (tile.items.length > 1) things++; }
    }
    if (free + Math.min(things, 60) > most) { most = free + Math.min(things, 60); best = { x, y }; }
  }
  return best;
}

/** A meadow, for the automatic check: no server data and no game files. */
export function madeUpWorld(): SceneWorld {
  const grass: SceneTile = { items: [{ id: 102, below: true }], walkable: true, ground: 150 };
  return {
    map: { tile: (x, y, z) => z === Z && x > 0 && y > 0 && x < 400 && y < 400 ? grass : undefined },
    town: { x: 100, y: 100 }, field: { x: 200, y: 200 },
    ...CAST,
  };
}

/** `count` creatures on free tiles around a place, nearest first. */
export function crowd(world: SceneWorld, around: Place, count: number, kind: 'people' | 'monsters', reach: { x: number; y: number }, firstId = 0x40000100): Mob[] {
  const spots: Place[] = [];
  for (let dy = -reach.y; dy <= reach.y; dy++) for (let dx = -reach.x; dx <= reach.x; dx++) {
    if (dy && (dx + dy) % 2 === 0 && world.map.tile(around.x + dx, around.y + dy, Z)?.walkable) spots.push({ x: around.x + dx, y: around.y + dy });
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
