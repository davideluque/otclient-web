import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { putItems } from '../../scripts/fetch-items';
import { contentHash } from '../../scripts/lib/webAssets';

const lists = { floorChange: [], stairs: [], ladders: [], doors: [], closedDoors: [], food: [], scripted: [], distRead: [], useRead: [], useable: [], moveable: [] };
const file = (more: object) => Buffer.from(JSON.stringify({ format: 'otc-web-items-1', ...lists, names: { 100: 'rope' }, ...more }));
const old = file({}), now = file({ ropeSpots: [386], ropes: [3003] });
const nameOf = (content: Buffer) => `items-${contentHash(content)}.json`;

let dir = '';
const manifest = async () => JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'items-'));
  await writeFile(join(dir, nameOf(old)), old);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 'otc-web-1', things: 'things-1.dat', items: nameOf(old), sheets: { count: 2 } }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it('puts the new items file into the set, keeps the old one, and changes nothing a second time', async () => {
  expect(await putItems(dir, now)).toBe(true);
  expect(await manifest()).toEqual({ format: 'otc-web-1', things: 'things-1.dat', items: nameOf(now), sheets: { count: 2 } });
  expect((await readdir(dir)).sort()).toEqual([nameOf(old), nameOf(now), 'manifest.json'].sort());
  expect(await readFile(join(dir, nameOf(now)))).toEqual(now);
  expect(await putItems(dir, now)).toBe(false);
});

it('writes a file again that was cut off', async () => {
  await writeFile(join(dir, nameOf(now)), now.subarray(0, 20));
  expect(await putItems(dir, now)).toBe(true);
  expect(await readFile(join(dir, nameOf(now)))).toEqual(now);
});

it('touches nothing when something else came, or the folder holds no set', async () => {
  const before = await manifest();
  for (const wrong of ['', 'Permission denied', '{"format":"other"}']) await expect(putItems(dir, Buffer.from(wrong))).rejects.toThrow('no items file');
  expect([await manifest(), await readdir(dir)]).toEqual([before, expect.arrayContaining([nameOf(old), 'manifest.json'])]);
  expect(await readdir(dir)).toHaveLength(2);
  await rm(join(dir, 'manifest.json'));
  await expect(putItems(dir, now)).rejects.toThrow('holds no 8.60 set');
});
