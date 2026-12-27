import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { putItems, withoutGreeting } from '../../scripts/fetch-items';
import * as output from '../../scripts/lib/assetOutput';
import { contentHash } from '../../scripts/lib/webAssets';

const written = vi.hoisted(() => [] as string[]);
vi.mock(import('../../scripts/lib/assetOutput'), async (original) => {
  const real = await original();
  return { ...real, writePrivateFile: vi.fn(async (path: string, content: Uint8Array | string) => { written.push(basename(path)); await real.writePrivateFile(path, content); }) };
});

const lists = { floorChange: [], stairs: [], ladders: [], doors: [], closedDoors: [], food: [], scripted: [], distRead: [], useRead: [], useable: [], moveable: [] };
const file = (more: object) => Buffer.from(JSON.stringify({ format: 'otc-web-items-1', ...lists, names: { 100: 'rope' }, ...more }));
const old = file({}), now = file({ ropeSpots: [386], ropes: [3003] });
const nameOf = (content: Buffer) => `items-${contentHash(content)}.json`;

let dir = '';
const manifest = async () => JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
beforeEach(async () => {
  written.length = 0;
  dir = await mkdtemp(join(tmpdir(), 'items-'));
  await writeFile(join(dir, nameOf(old)), old);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 'otc-web-1', things: 'things-1.dat', items: nameOf(old), sheets: { count: 2 } }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it('puts the new items file into the set, keeps the old one, and changes nothing a second time', async () => {
  expect(await putItems(dir, now)).toBe(true);
  expect(await manifest()).toEqual({ format: 'otc-web-1', things: 'things-1.dat', items: nameOf(now), sheets: { count: 2 } });
  expect((await readdir(dir)).sort()).toEqual([nameOf(old), nameOf(now), 'manifest.json'].sort());
  expect([await readFile(join(dir, nameOf(old))), await readFile(join(dir, nameOf(now)))]).toEqual([old, now]);
  expect((await stat(join(dir, nameOf(now)))).mode & 0o777).toBe(0o600);
  // The manifest last, and the second time nothing at all.
  expect(written).toEqual([nameOf(now), 'manifest.json']);
  expect(await putItems(dir, now)).toBe(false);
  expect(written).toHaveLength(2);
});

it('goes on with the old file when the manifest cannot be written', async () => {
  const before = await manifest(), write = vi.mocked(output.writePrivateFile), real = write.getMockImplementation()!;
  write.mockImplementation(async (path, content) => { if (basename(path) === 'manifest.json') throw Error('disk full'); await real(path, content); });
  await expect(putItems(dir, now)).rejects.toThrow('disk full');
  write.mockImplementation(real);
  expect(await manifest()).toEqual(before);
});

it('never writes into a folder that git watches', async () => {
  await mkdir(join(dir, '.git'));
  await expect(putItems(dir, now)).rejects.toThrow('git work tree');
  expect(written).toEqual([]);
});

it('leaves out what a login prints before the file', () => {
  expect(withoutGreeting(Buffer.concat([Buffer.from('Welcome {back}\n'), now]))).toEqual(now);
  expect(withoutGreeting(now)).toEqual(now);
  expect(String(withoutGreeting(Buffer.from('Welcome')))).toBe('Welcome');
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
  await writeFile(join(dir, 'manifest.json'), '{');
  await expect(putItems(dir, now)).rejects.toThrow('holds no 8.60 set');
  await rm(join(dir, 'manifest.json'));
  await expect(putItems(dir, now)).rejects.toThrow('holds no 8.60 set');
});
