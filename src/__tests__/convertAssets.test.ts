// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gitWorkTreeOf, isInside, openAssetOutput, OutputRefused } from '../../scripts/lib/assetOutput';
import { convertAssets, type ConvertResult } from '../../scripts/lib/convertAssets';
import { readLookTypes } from '../../scripts/lib/serverFiles';
import { makeLoginScene } from '../../scripts/lib/loginScene';
import { orderByMap } from '../../scripts/lib/mapOrder';
import type { WebAssetManifest } from '../../scripts/lib/webAssets';
import { DatAttr, parseThings, type DatFile, type FrameGroup } from '../lib/dat';
import { parseItemKnowledge } from '../lib/jamera/itemKnowledge';
import { orderAt } from '../lib/jamera/loginSceneFile';
import { OtbFlags } from '../lib/otb';
import { appearance, message, officialSheet, type Field, type Paint } from './fixtures/officialAssets';

// Sheet 1: 32x32 sprites 1-144, sprite n in one flat colour. Sprite 5 has a
// half-transparent pixel and a hole, sprite 6 repeats sprite 1, 7 is empty.
const small: Paint = (x, y) => {
  const id = Math.floor(y / 32) * 12 + Math.floor(x / 32) + 1;
  if (id === 7) return null;
  if (id === 5 && x % 32 === 3 && y % 32 === 1) return [10, 20, 30, 128];
  if (id === 5 && x % 32 === 4 && y % 32 === 1) return null;
  return [id === 6 ? 1 : id, 50, 200];
};
// Sheet 2: 64x64 sprites 145-180; each 32x32 quarter has its own colour.
const large: Paint = (x, y) => [100 + Math.floor((x % 64) / 32), 100 + Math.floor((y % 64) / 32), 145 + Math.floor(y / 64) * 6 + Math.floor(x / 64)];

const u16 = (v: number) => [v & 255, v >> 8];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const node = (data: number[], ...children: number[][]) =>
  [0xfe, ...data.flatMap((b) => b >= 0xfd ? [0xfd, b] : [b]), ...children.flat(), 0xff];

/** The picture hash of items.otb for one 32x32 cell, written out independently. */
function cellHash(color: Paint): number[] {
  const bytes: number[] = [];
  for (let y = 31; y >= 0; y--) for (let x = 0; x < 32; x++) {
    const c = color(x, y);
    bytes.push(...(c && c[3] !== 0 ? [c[2], c[1], c[0], 0] : [0x11, 0x11, 0x11, 0]));
  }
  return [...createHash('md5').update(Uint8Array.from(bytes)).digest()];
}
const smallHash = (id: number) => cellHash((x, y) => small(((id - 1) % 12) * 32 + x, Math.floor((id - 1) / 12) * 32 + y));
const BLANK = cellHash(() => null);

const { Moveable, Pickupable, Stackable } = OtbFlags;
type Item = [id: number, group: number, flags: number, hash: number[], topOrder?: number];
const otbFile = (items: Item[]) => Uint8Array.from([0, 0, 0, 0, ...node(
  [0, 0, 0, 0, 0, 1, 140, 0, ...u32(3), ...u32(20), ...u32(1), ...new Array<number>(128).fill(0)],
  ...items.map(([id, group, flags, hash, topOrder]) => node([group, ...u32(flags), 0x10, 2, 0, ...u16(id), 0x11, 2, 0, ...u16(id),
    0x20, 16, 0, ...hash, ...topOrder ? [0x2b, 1, 0, topOrder] : []])),
)]);
const ITEMS: Item[] = [
  [100, 1, 0, smallHash(1)],
  // The game files call 101 stackable; the server does not.
  [101, 0, Pickupable | Moveable, smallHash(5)],
  [102, 0, 0, BLANK],
  [103, 0, Stackable | Pickupable | Moveable, smallHash(9)],
  [104, 0, 0, smallHash(20), 3],
  [106, 0, 0, smallHash(30)],
  // Hidden by the server though the game files have a picture.
  [107, 0, 0, BLANK],
  // Blank in both at first, but animated.
  [108, 0, 0, BLANK],
  [109, 0, 0, smallHash(31)],
];

const mapFile = (tiles: Array<[x: number, y: number, ...ids: number[]]>) => Uint8Array.from([0, 0, 0, 0, ...node(
  [0, ...u32(2), ...u16(256), ...u16(256), ...u32(3), ...u32(20)],
  node([2], ...tiles.map(([x, y, ...ids]) => node([4, ...u16(x), ...u16(y), 7],
    node([5, 0, 0], ...ids.map((id) => node([6, ...u16(id)])))))),
)]);

const flag = (number: number, ...fields: Field[]): Field => [number, message(...fields)];
const objects = [
  appearance(100, [{ spriteIds: [1, 6], patternX: 2 }], [flag(1, [1, 130]), flag(14 as number), [32, 1]]),
  appearance(101, [{ spriteIds: [5] }], [[6, 1], [18, 1], flag(23, [1, 7], [2, 215]), flag(26, [1, 8], [2, 4])]),
  appearance(104, [{ spriteIds: [20, 21], phases: [[100, 200], [300, 400]], loopType: -1 }], [[4, 1], flag(21, [1, 2])]),
  appearance(106, [{ spriteIds: [145] }], [[13, 1]]),
  appearance(107, [{ spriteIds: [50] }], [[13, 1]]),
  appearance(108, [{ spriteIds: [7, 51], phases: [[100, 100], [100, 100]] }]),
  // Sprite 999 is on no sheet.
  appearance(109, [{ spriteIds: [31, 999], patternX: 2 }]),
];
const outfit = appearance(2, [
  { kind: 0, patternX: 2, layers: 2, spriteIds: [40, 41, 42, 43] },
  { kind: 1, patternX: 2, layers: 1, spriteIds: [44, 45, 46, 47], phases: [[50, 50], [60, 60]] },
]);

let root: string;
let official: string;
let server: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'convert-assets-'));
  official = join(root, 'official');
  server = join(root, 'data');
  for (const dir of ['official', 'data/items', 'data/lib', 'data/scripts', 'data/world']) await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(official, 'catalog-content.json'), JSON.stringify([
    { type: 'appearances', file: 'appearances.dat' },
    { type: 'sprite', file: 'b.lzma', spritetype: 3, firstspriteid: 145, lastspriteid: 180, area: 0 },
    { type: 'sprite', file: 'a.lzma', spritetype: 0, firstspriteid: 1, lastspriteid: 144, area: 0 },
  ]));
  await writeFile(join(official, 'a.lzma'), officialSheet(small));
  await writeFile(join(official, 'b.lzma'), officialSheet(large));
  await writeFile(join(official, 'appearances.dat'), Uint8Array.from(message(
    ...objects.map((o): Field => [1, o]), [2, outfit],
    [3, appearance(1, [{ spriteIds: [60] }])], [4, appearance(2, [{ spriteIds: [61] }])],
  )));
  await writeFile(join(server, 'items/items.otb'), otbFile(ITEMS));
  await writeFile(join(server, 'items/items.xml'), '<items><item id="101" name="test coin"/></items>');
  await writeFile(join(server, 'scripts/monster.lua'), 'outfit = { lookType = 4 }');
  await writeFile(join(server, 'world/world.otbm'), mapFile([[10, 10, 104], [11, 10, 104, 100]]));
}, 30_000);
afterAll(() => rm(root, { recursive: true, force: true }));

describe('convertAssets', () => {
  let out: string;
  let result: ConvertResult;
  let manifest: WebAssetManifest;
  let dat: DatFile;
  let sheets: Uint8Array[];
  beforeAll(async () => {
    out = join(root, 'out');
    result = await convertAssets({ officialDir: official, serverDir: server, outDir: out });
    manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as WebAssetManifest;
    dat = parseThings(new Uint8Array(await readFile(join(out, manifest.things))).buffer);
    sheets = await Promise.all(manifest.sheets.files.map(async (name) => {
      const png = await readFile(join(out, name));
      // IHDR takes 25 bytes after the 8-byte signature; IDAT follows.
      return inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    }));
  }, 30_000);

  /** RGBA of pixel (x, y) of a sprite, found the way docs/assets-860.md describes. */
  const pixel = (sprite: number, x: number, y: number) => {
    const cell = (sprite - 1) % 256;
    const at = (Math.floor(cell / 16) * 32 + y) * 2049 + 1 + ((cell % 16) * 32 + x) * 4;
    return [...sheets[Math.floor((sprite - 1) / 256)].subarray(at, at + 4)];
  };
  const item = (id: number) => dat.items[id - 100];
  const colors = (group: FrameGroup) => group.spriteIds.map((id) => id === 0 ? null : pixel(id, 0, 0).slice(0, 3));

  it('writes a private folder with exactly the files of the manifest', async () => {
    expect((await stat(out)).mode & 0o777).toBe(0o700);
    expect((await readdir(out)).sort()).toEqual(['manifest.json', manifest.things, manifest.items, ...manifest.sheets.files].sort());
    expect(manifest).toMatchObject({ format: 'otc-web-1', sheets: { cell: 32, columns: 16, rows: 16, count: 1 } });
  });

  it('keeps colours, alpha and holes', () => {
    const [sprite] = item(101).frameGroup.spriteIds;
    expect(pixel(sprite, 0, 0)).toEqual([5, 50, 200, 255]);
    expect(pixel(sprite, 3, 1)).toEqual([10, 20, 30, 128]);
    expect(pixel(sprite, 4, 1)).toEqual([0, 0, 0, 0]);
  });

  it('cuts large sprites into cells, bottom right first', () => {
    expect(item(106).frameGroup).toMatchObject({ width: 2, height: 2, exactSize: 64 });
    expect(colors(item(106).frameGroup)).toEqual([[101, 101, 145], [100, 101, 145], [101, 100, 145], [100, 100, 145]]);
  });

  it('stores identical cells once and map items first', () => {
    // The map shows 104 (2 frames) and 100 (one picture twice).
    expect(item(100).frameGroup.spriteIds[0]).toBe(item(100).frameGroup.spriteIds[1]);
    expect(new Set([...item(100).frameGroup.spriteIds, ...item(104).frameGroup.spriteIds])).toEqual(new Set([1, 2, 3]));
    expect(result.mapSheets).toBe(1);
  });

  it('takes wire flags and stack order from the server, the rest from the game files', () => {
    expect(item(100).attrs.get(DatAttr.Ground)).toBe(130);
    expect(item(101).attrs.has(DatAttr.Stackable)).toBe(false);
    expect(item(101).attrs.get(DatAttr.Light)).toEqual({ intensity: 7, color: 215 });
    expect(item(101).attrs.get(DatAttr.Displacement)).toEqual({ x: 8, y: 4 });
    expect(item(103).attrs.has(DatAttr.Stackable)).toBe(true);
    expect(item(104).attrs.has(DatAttr.OnTop)).toBe(true);
    expect(item(104).attrs.has(DatAttr.HookEast)).toBe(true);
  });

  it('keeps animation timing', () => {
    expect(item(104).frameGroup.animation).toEqual({
      async: false, loopCount: -1, startPhase: 0, durations: [{ min: 100, max: 200 }, { min: 300, max: 400 }],
    });
  });

  it('splits outfits into standing and walking', () => {
    expect(dat.creatures[1].frameGroup).toMatchObject({ numPatternX: 2, layers: 2, animationPhases: 1 });
    expect(dat.creatures[1].walkGroup).toMatchObject({ numPatternX: 2, layers: 1, animationPhases: 2 });
    expect(colors(dat.creatures[1].walkGroup!).map((c) => c![0])).toEqual([44, 45, 46, 47]);
  });

  it('fills every gap: visible placeholders, but nothing for items the server hides', () => {
    expect(item(102).frameGroup.spriteIds).toEqual([0]);
    const placeholder = item(103).frameGroup.spriteIds;
    expect(pixel(placeholder[0], 10, 12)).toEqual([150, 150, 150, 255]);
    expect(item(105).frameGroup.spriteIds).toEqual(placeholder);
    expect(dat.creatures.map((c) => c.frameGroup.spriteIds[0] === placeholder[0])).toEqual([true, false, true, true]);
    expect(dat.missiles[0].frameGroup.spriteIds).toEqual(placeholder);
  });

  it('hides what the server hides, unless both agree on a blank first frame', () => {
    expect(item(107).frameGroup.spriteIds).toEqual([0]);
    expect(item(107).attrs.has(DatAttr.NotWalkable)).toBe(true);
    expect(colors(item(108).frameGroup)).toEqual([null, [51, 50, 200]]);
    expect(result.report.lines).toContain('items the server hides, left empty: 1 (107)');
  });

  it('shows and reports sprites no sheet contains', () => {
    const [known, lost] = item(109).frameGroup.spriteIds;
    expect(pixel(known, 0, 0)).toEqual([31, 50, 200, 255]);
    expect(lost).toBe(item(103).frameGroup.spriteIds[0]);
    expect(result.report.lines).toContain('sprites no sheet contains (placeholders): 1 (999)');
  });

  it('writes the item roles', async () => {
    const roles = parseItemKnowledge(await readFile(join(out, manifest.items), 'utf8'));
    expect(roles.itemNames!.get(101)).toBe('test coin');
    expect([...roles.moveableIds]).toEqual([101, 103]);
  });

  it('draws the town behind the login from the set and the map', async () => {
    const files = new Map<string, Uint8Array | string>();
    const plan = {
      x: 9, y: 9, width: 4, height: 4, view: { width: 64, height: 64, from: [0, 0] as [number, number], to: [64, 64] as [number, number] }, stage: [11, 10] as [number, number],
      walkers: [{ look: { lookType: 2, head: 0, body: 0, legs: 0, feet: 0 }, way: [[10, 10], [11, 10]] as [number, number][], stepMs: 500, restMs: 0, startMs: 0 }],
    };
    const emit = async (name: string, bytes: Uint8Array | string) => { files.set(name, bytes); };
    const scene = await makeLoginScene(out, server, plan, emit);
    expect(scene).toMatchObject({ width: 128, height: 128, stage: { x: 64, y: 56, order: orderAt(2, 1) }, people: [{ width: 32, height: 32, path: [[1, 1], [2, 1]], stepMs: 500 }] });
    // Standing and two steps, in all four directions.
    expect(scene.people[0].poses.map(row => row.length)).toEqual([3, 3, 3, 3]);
    // The hanging thing changes its picture and is drawn over whoever stands on its tile.
    const [thing] = scene.props;
    expect(thing).toMatchObject({ x: 32, y: 32, order: orderAt(1, 1) + .5, frameMs: 100 });
    expect(thing.frames).toHaveLength(2);
    // The file that names the others comes last.
    expect([...files.keys()]).toEqual([scene.ground, scene.roof, scene.light, scene.sprites, 'login-scene.json']);
    const png = files.get(scene.ground) as Buffer, rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    expect([...rows.subarray(32 * 513 + 1 + 64 * 4, 32 * 513 + 1 + 64 * 4 + 4)]).toEqual([1, 50, 200, 255]);
    await expect(makeLoginScene(out, server, { ...plan, walkers: [{ ...plan.walkers[0], way: [[12, 10]] }] }, emit)).rejects.toThrow('Nobody can walk');
    await expect(makeLoginScene(out, server, { ...plan, stage: [12, 10] }, emit)).rejects.toThrow('Nobody can walk');
  });

  it('reports what differs from the server', () => {
    // 100, 101, 104 and 109 are drawn alike; 106 is another picture.
    expect(result.report.pictures).toBe(0.8);
    // One of seven items differs in a flag.
    expect(result.report.verdict).toBe('DOES NOT MATCH');
    expect(result.report.lines.join('\n')).toMatch(/stackable: 1 differences \(101\)/);
    expect(result.report.lines.join('\n')).toMatch(/not in the game files: 1 \(4\)/);
  });

  it('refuses to overwrite without force, and then drops stale files only', async () => {
    await expect(convertAssets({ officialDir: official, serverDir: server, outDir: out })).rejects.toThrow(OutputRefused);
    await writeFile(join(out, 'mine.txt'), 'keep');
    await writeFile(join(server, 'items/items.xml'), '<items><item id="101" name="other coin"/></items>');
    await convertAssets({ officialDir: official, serverDir: server, outDir: out, force: true });
    const files = await readdir(out);
    expect(files).toContain('mine.txt');
    expect(files).not.toContain(manifest.items);
    expect(files).toHaveLength(5);
  }, 30_000);

  it('never writes into the folders it reads', async () => {
    for (const dir of [official, join(server, 'web')]) {
      await expect(convertAssets({ officialDir: official, serverDir: server, outDir: dir })).rejects.toThrow(OutputRefused);
    }
  });

  it('says MATCH when flags and pictures agree', async () => {
    const same = join(root, 'same');
    await mkdir(join(same, 'items'), { recursive: true });
    for (const dir of ['lib', 'scripts']) await mkdir(join(same, dir));
    await writeFile(join(same, 'items/items.xml'), '<items/>');
    await writeFile(join(same, 'items/items.otb'), otbFile([
      [100, 1, 0, smallHash(1)], [101, 0, Stackable | Pickupable, smallHash(5)], [104, 0, 0, smallHash(20), 3],
    ]));
    const { report } = await convertAssets({ officialDir: official, serverDir: same, outDir: join(root, 'out2') });
    expect(report.verdict).toBe('MATCH');
  }, 30_000);
});

describe('gitWorkTreeOf', () => {
  it('finds a repository above a folder that does not exist yet, also through links', async () => {
    const repo = join(root, 'repo');
    await mkdir(join(repo, 'sub'), { recursive: true });
    // Linked work trees have a .git file instead of a folder.
    await writeFile(join(repo, '.git'), 'gitdir: elsewhere');
    await symlink(join(repo, 'sub'), join(root, 'link'));
    expect(await gitWorkTreeOf(join(repo, 'sub/new/deeper'))).not.toBeNull();
    expect(await gitWorkTreeOf(join(root, 'link/new'))).not.toBeNull();
    expect(await gitWorkTreeOf(join(root, 'new'))).toBeNull();
    await expect(convertAssets({ officialDir: official, serverDir: server, outDir: join(repo, 'x') })).rejects.toThrow(OutputRefused);
  });
});

describe('isInside', () => {
  it('follows links and compares whole names', async () => {
    const source = join(root, 'source');
    await mkdir(source);
    await symlink(source, join(root, 'alias'));
    expect(await isInside(join(root, 'alias/new/set'), source)).toBe(true);
    expect(await isInside(join(source, 'x'), join(root, 'alias'))).toBe(true);
    expect(await isInside(join(source, '..web'), source)).toBe(true);
    expect(await isInside(join(root, 'source-web'), source)).toBe(false);
  });
});

describe('openAssetOutput', () => {
  const text = (value: string) => new TextEncoder().encode(value);
  const manifest = (sheet: string) => text(JSON.stringify({
    format: 'otc-web-1', things: 'things-1.dat', items: 'items-1.json', sheets: { files: [sheet] },
  }));

  it('keeps the old set complete until the new manifest is in place', async () => {
    const dir = join(root, 'replace');
    const first = await openAssetOutput(dir, false, []);
    for (const name of ['things-1.dat', 'items-1.json', 'sheet-a.png']) await first.emit(name, text(name));
    await first.emit('manifest.json', manifest('sheet-a.png'));
    await first.finish();
    const before = await stat(join(dir, 'things-1.dat'));
    await truncate(join(dir, 'items-1.json'), 2);

    const second = await openAssetOutput(dir, true, []);
    for (const name of ['things-1.dat', 'items-1.json', 'sheet-b.png']) await second.emit(name, text(name));
    expect(await readFile(join(dir, 'sheet-a.png'), 'utf8')).toBe('sheet-a.png');
    expect(await readFile(join(dir, 'manifest.json'), 'utf8')).toContain('sheet-a.png');
    await second.emit('manifest.json', manifest('sheet-b.png'));
    await second.finish();

    expect((await readdir(dir)).sort()).toEqual(['items-1.json', 'manifest.json', 'sheet-b.png', 'things-1.dat']);
    // Unchanged files are left alone; a cut-off one is repaired.
    expect(await stat(join(dir, 'things-1.dat'))).toMatchObject({ ino: before.ino, mtimeMs: before.mtimeMs });
    expect(await readFile(join(dir, 'items-1.json'), 'utf8')).toBe('items-1.json');
  });
});

it('reads outfits from Lua and XML, with more files than one batch', async () => {
  const dir = join(root, 'looks');
  await mkdir(dir);
  for (let i = 1; i <= 70; i++) await writeFile(join(dir, `${i}.xml`), `<npc><look body="3" type="${i}" typeex="900"/></npc>`);
  await writeFile(join(dir, 'a.lua'), 'lookType = 200');
  const types = await readLookTypes(dir);
  expect(types.size).toBe(71);
  expect(types.has(900)).toBe(false);
});

it('puts common map items first, then area by area', () => {
  const tiles = Array.from({ length: 40 }, (_, i) => ({ x: i * 16, y: 0, z: 7, clientIds: i === 3 ? [1, 500] : i === 2 ? [1, 900] : [1] }));
  expect(orderByMap(tiles, () => 1, 0.5)).toEqual([1, 900, 500]);
});
