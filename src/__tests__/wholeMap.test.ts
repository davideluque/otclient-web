// @vitest-environment node
// The colours of the server's map (#957), here from a map made up for the test.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import { publicFileProblems } from '../../scripts/check-public-files';
import { makeWholeMap } from '../../scripts/lib/wholeMap';
import { DatAttr, type ThingType } from '../lib/dat';
import { minimapIndexToRgb } from '../lib/minimap';
import { packFloor, unpackFloor } from '../lib/wholeMap';

const u16 = (v: number) => [v & 255, v >> 8];
const node = (data: number[], ...children: number[][]): number[] =>
  [0xfe, ...data.flatMap(b => b >= 0xfd ? [0xfd, b] : [b]), ...children.flat(), 0xff];
type Tile = [x: number, y: number, z: number, ...ids: number[]];
const mapFile = (...tiles: Tile[]) => Uint8Array.from([0, 0, 0, 0, ...node(
  [0, 2, 0, 0, 0, ...u16(2048), ...u16(2048), 3, 0, 0, 0, 20, 0, 0, 0],
  node([2], ...tiles.map(([x, y, z, ...ids]) => node([4, ...u16(x & ~255), ...u16(y & ~255), z],
    node([5, x & 255, y & 255], ...ids.map(id => node([6, ...u16(id)])))))),
)]).buffer;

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

it('does not take a broken file', () => {
  const floor = packFloor([{ column: 1, row: 2, png: Uint8Array.of(1, 2, 3) }, { column: 3, row: 4, png: Uint8Array.of(4) }]);
  expect(unpackFloor(floor)).toEqual([{ column: 1, row: 2, png: Uint8Array.of(1, 2, 3) }, { column: 3, row: 4, png: Uint8Array.of(4) }]);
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
    const kind = name.endsWith('.json') ? 'json' : 'txt';
    expect(publicFileProblems('dist/notes.' + kind, bytes), name).toEqual([kind === 'json' ? 'a converted asset manifest' : 'the whole map of a server']);
    // As the check runs after every public build.
    folder = await mkdtemp(join(tmpdir(), 'public-'));
    const check = () => execFileSync(process.execPath, [join(__dirname, '../../scripts/check-public-files.ts'), folder!], { stdio: 'pipe' });
    await writeFile(join(folder, 'index.html'), '<p>fine</p>');
    expect(check).not.toThrow();
    await writeFile(join(folder, 'notes.' + kind), bytes);
    expect(check).toThrow(/must never be public/);
    await rm(folder, { recursive: true });
  }
});
