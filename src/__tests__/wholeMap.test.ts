// @vitest-environment node
// The colours of the server's map (#957), here from a map made up for the test.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import { publicFileProblems } from '../../scripts/check-public-files';
import { makeWholeMap } from '../../scripts/lib/wholeMap';
import { DatAttr, type ThingType } from '../lib/dat';
import { minimapIndexToRgb } from '../lib/mapColours';
import { packFloor, unpackFloor } from '../lib/wholeMap';

const u16 = (v: number) => [v & 255, v >> 8];
const node = (data: number[], ...children: number[][]): number[] =>
  [0xfe, ...data.flatMap(b => b >= 0xfd ? [0xfd, b] : [b]), ...children.flat(), 0xff];
type Tile = [x: number, y: number, z: number, ...ids: number[]];
/** One tile in an area of its own, which begins `right` tiles before it. */
const tileNode = ([x, y, z, ...ids]: Tile, right = x & 255) => node([4, ...u16(x - right), ...u16(y & ~255), z],
  node([5, right, y & 255], ...ids.map(id => node([6, ...u16(id)]))));
const mapOf = (...areas: number[][]) => Uint8Array.from([0, 0, 0, 0, ...node(
  [0, 2, 0, 0, 0, ...u16(2048), ...u16(2048), 3, 0, 0, 0, 20, 0, 0, 0], node([2], ...areas))]).buffer;
const mapFile = (...tiles: Tile[]) => mapOf(...tiles.map(tile => tileNode(tile)));

const thing = (id: number, colour: number | null, ...attrs: DatAttr[]): [number, ThingType] =>
  [id, { id, attrs: new Map<number, boolean | number>([...attrs.map(attr => [attr, true] as const), ...colour === null ? [] : [[DatAttr.MinimapColor, colour] as const]]) } as unknown as ThingType];
const GRASS = 101, WALL = 102, BORDER = 103, CRATE = 104, COIN = 105, BARREL = 106;
const things = new Map([thing(GRASS, 24, DatAttr.Ground), thing(WALL, 186, DatAttr.OnBottom), thing(BORDER, 121, DatAttr.GroundBorder), thing(CRATE, 51), thing(COIN, null), thing(BARREL, 86)]);

async function make(map: ArrayBuffer, otb?: Parameters<typeof makeWholeMap>[0]['otb']) {
  const files = new Map<string, Uint8Array | string>();
  const index = await makeWholeMap({ map, things, otb }, async (name, bytes) => { files.set(name, bytes); });
  /** The colour in the file, or null where a pixel is see-through. */
  const colour = (x: number, y: number, z: number): number | null => {
    const part = unpackFloor(files.get(index.floors.find(floor => floor.z === z)!.file) as Uint8Array).find(({ column, row }) => column === x >> 8 && row === y >> 8);
    if (!part) return null;
    const png = Buffer.from(part.png), chunk = (type: string) => { const at = png.indexOf(type); return png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)); };
    const place = inflateSync(chunk('IDAT'))[(y & 255) * 257 + 1 + (x & 255)];
    return (chunk('tRNS')[place] ?? 255) === 0 ? null : chunk('PLTE').readUIntBE(place * 3, 3);
  };
  return { files, index, colour };
}

it('keeps the upper colour of every tile, each floor in a file of its own', async () => {
  const { files, index, colour } = await make(mapFile(
    [10, 10, 7, GRASS], [11, 10, 7, GRASS, WALL], [12, 10, 7, GRASS, WALL, BORDER], [13, 10, 7, GRASS, COIN], [14, 10, 7, GRASS, CRATE, BARREL],
    [300, 700, 7, GRASS], [10, 10, 8, GRASS]));
  const rgb = [24, 186, 186, 24, 51].map(minimapIndexToRgb); // Of loose things the client asks the first one first.
  expect([10, 11, 12, 13, 14].map(x => colour(x, 10, 7))).toEqual(rgb);
  expect([colour(300, 700, 7), colour(10, 10, 8)]).toEqual([rgb[0], rgb[0]]);
  expect([colour(15, 10, 7), colour(301, 700, 7), colour(11, 10, 8), colour(600, 10, 7)]).toEqual([null, null, null, null]);
  expect(index.floors.map(floor => floor.z)).toEqual([7, 8]);
  expect([...files.keys()]).toEqual([...index.floors.map(floor => floor.file), 'whole-map.json']);
});

it('reads a map with the server\'s own numbers through its items.otb, and refuses it without', async () => {
  const map = mapFile([10, 10, 7, 5001], [11, 10, 7, 5001, 5002]);
  await expect(make(map)).rejects.toThrow('give its items.otb');
  const { colour } = await make(map, { clientIds: new Map([[5001, GRASS], [5002, WALL]]), subTypeItemIds: new Set() });
  expect([colour(10, 10, 7), colour(11, 10, 7)]).toEqual([24, 186].map(minimapIndexToRgb));
  await expect(make(mapFile())).rejects.toThrow('no tiles');
});

it('refuses a map with tiles where none can be, or too far apart', async () => {
  await expect(make(mapOf(tileNode([65536, 10, 7, GRASS], 1)))).rejects.toThrow('a tile at 65536, 10, 7');
  await expect(make(mapFile([10, 10, 16, GRASS]))).rejects.toThrow('a tile at 10, 10, 16');
  await expect(make(mapFile(...Array.from({ length: 8193 }, (_, i): Tile => [(i & 255) * 256, (i >> 8) * 256, 7, GRASS])))).rejects.toThrow('too far apart');
});

const picture = (width: number, height: number, ...more: number[]) => {
  const png = Buffer.alloc(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]); png.write('IHDR', 12); png.writeUInt32BE(width, 16); png.writeUInt32BE(height, 20);
  return Uint8Array.from([...png, ...more]);
};
it('does not take a broken file', () => {
  const parts = [{ column: 1, row: 2, png: picture(256, 256, 7) }, { column: 3, row: 4, png: picture(256, 256) }], floor = packFloor(parts);
  expect(unpackFloor(floor)).toEqual(parts);
  // The same place twice, no picture, something else, and pictures of another size.
  for (const bad of [[parts[0], parts[0]], ...[new Uint8Array(0), new Uint8Array(40), picture(256, 512), picture(65536 + 256, 256)].map(png => [{ column: 1, row: 2, png }])]) {
    expect(() => unpackFloor(packFloor(bad))).toThrow('Broken floor');
  }
  expect(() => packFloor(Array(65536).fill(parts[0]))).toThrow('Too many parts');
  for (const length of [0, 5, 11, 15, floor.length - 1]) expect(() => unpackFloor(floor.subarray(0, length)), String(length)).toThrow();
  expect(() => unpackFloor(Uint8Array.from(floor, (byte, i) => i === 0 ? 0 : byte))).toThrow('Not a floor');
});

let folder: string | undefined;
afterEach(async () => { if (folder) await rm(folder, { recursive: true, force: true }); folder = undefined; });
it('is refused in everything public, under any name', async () => {
  const { files } = await make(mapFile([10, 10, 7, GRASS]));
  for (const [name, content] of files) {
    const bytes = Buffer.from(content as Uint8Array);
    expect(publicFileProblems('dist/assets/860/' + name, bytes), name).toContain('named like a Tibia game file');
    const what = name.endsWith('.json') ? 'a converted asset manifest' : 'the whole map of a server';
    for (const kind of ['json', 'txt', 'md']) expect(publicFileProblems('dist/notes.' + kind, bytes), name).toEqual([what]);
    // As the check runs after every public build.
    folder = await mkdtemp(join(tmpdir(), 'public-'));
    const check = () => execFileSync(process.execPath, [join(__dirname, '../../scripts/check-public-files.ts'), folder!], { stdio: 'pipe' });
    await writeFile(join(folder, 'index.html'), '<p>fine</p>');
    expect(check).not.toThrow();
    await writeFile(join(folder, 'notes.txt'), bytes);
    expect(check).toThrow(/must never be public/);
    await rm(folder, { recursive: true });
  }
});

it('runs as a command: it only reads the folder of the map, and leaves no old floors behind', async () => {
  folder = await mkdtemp(join(tmpdir(), 'whole-map-'));
  const set = join(folder, 'set'), server = join(folder, 'server'), map = join(server, 'world.otbm');
  const command = (script: string, ...args: string[]) => execFileSync(process.execPath, ['--import', 'tsx', join(__dirname, '../../scripts', script), ...args], { stdio: 'pipe', encoding: 'utf8' });
  const floors = async () => (await readdir(set)).filter(name => name.startsWith('whole-map-')).map(name => name.split('-')[2]).sort();
  command('make-placeholder-assets.ts', set); // Its item 100 is a ground with a colour.
  await mkdir(server);
  await writeFile(map, new Uint8Array(mapFile([10, 10, 7, 100], [10, 10, 8, 100])));
  // A link in the place of the file that is being written must lead nowhere.
  await writeFile(join(folder, 'other'), 'untouched');
  await symlink(join(folder, 'other'), join(set, '.whole-map.json.tmp'));
  expect(command('make-whole-map.ts', set, map)).toContain('2 floors');
  expect(await floors()).toEqual(['7', '8']);
  expect(await readFile(join(folder, 'other'), 'utf8')).toBe('untouched');

  await writeFile(map, new Uint8Array(mapFile([10, 10, 6, 100])));
  command('make-whole-map.ts', set, map);
  expect(await floors()).toEqual(['6']);
  expect(await readdir(server)).toEqual(['world.otbm']);

  // Neither the map's folder itself, nor the one behind a link to the map, nor one that git watches.
  await symlink(map, join(folder, 'link.otbm'));
  await mkdir(join(server, 'set'));
  expect(() => command('make-whole-map.ts', join(server, 'set'), join(folder!, 'link.otbm'))).toThrow(/which is only read/);
  await mkdir(join(set, '.git'));
  expect(() => command('make-whole-map.ts', set, map)).toThrow(/inside the git work tree/);
}, 60_000);
