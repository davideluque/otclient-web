// @vitest-environment jsdom
// The whole map in the large map (#957): what is asked for, what is decoded, and what a late answer does.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chunkKey } from '../lib/exploredMap';
import { createWholeMap, MAX_DECODED, type WholeMapLayer } from '../lib/map/wholeMapLayer';
import { packFloor, readWholeMap } from '../lib/wholeMap';

const HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0];
/** Parts beside each other from column 0 on; the last byte of each picture is its floor. */
const floorFile = (z: number, count = 2) => packFloor(Array.from({ length: count }, (_, column) => ({ column, row: 0, png: Uint8Array.from([...HEAD, column, z]) })));
const key = (column: number, z: number) => chunkKey(column * 256, 0, z);
const index = { format: 'otc-web-map-1', floors: [{ z: 7, file: 'seven.bin' }, { z: 8, file: 'eight.bin' }] };

interface Picture { floor: number; close: () => void; closed: boolean }
let pictures: Picture[] = [];
/** Files by name; a missing one is a 404. A promise is a download that is still on the way. */
let files: Record<string, unknown> = {};
let asked: string[] = [], signals: Record<string, AbortSignal | undefined> = {};
let layer: WholeMapLayer | null = null;
const changed = vi.fn(), failed = vi.fn();
const decode = vi.fn(async (blob: Blob) => {
  const bytes = new Uint8Array(await new Response(blob).arrayBuffer().catch(() => new ArrayBuffer(0)));
  const picture: Picture = { floor: bytes[bytes.length - 1], closed: false, close() { this.closed = true; } };
  pictures.push(picture);
  return picture;
});
const settle = () => new Promise(done => setTimeout(done, 20));
const shown = (column: number, z: number) => (layer!.part(key(column, z)) as unknown as Picture | null)?.floor ?? null;
const later = <T>() => { let arrive!: (value: T) => void; const promise = new Promise<T>(done => { arrive = done; }); return { promise, arrive }; };

beforeEach(() => {
  pictures = []; asked = []; signals = {};
  files = { 'whole-map.json': index, 'seven.bin': floorFile(7), 'eight.bin': floorFile(8) };
  changed.mockClear(); failed.mockClear(); decode.mockClear();
  // jsdom's Blob is not that of Response.
  vi.stubGlobal('Blob', class { bytes: Uint8Array; constructor([bytes]: Uint8Array[]) { this.bytes = bytes; } });
  vi.stubGlobal('Response', class { blob: { bytes: Uint8Array }; constructor(blob: { bytes: Uint8Array }) { this.blob = blob; } async arrayBuffer() { return Uint8Array.from(this.blob.bytes).buffer; } });
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
    const name = url.replace('/set/', '');
    asked.push(name); signals[name] = options?.signal ?? undefined;
    const content = await files[name];
    if (content instanceof Error) throw content;
    return { ok: content !== undefined, status: content === undefined ? 404 : 200, json: async () => content, arrayBuffer: async () => Uint8Array.from(content as Uint8Array).buffer };
  });
});
afterEach(() => { layer?.close(); layer = null; vi.unstubAllGlobals(); });

it('is there only where the host has the files, and asks again until it has', async () => {
  const map = createWholeMap('/set/');
  expect(asked).toEqual([]);
  for (const nothing of [undefined, new Error('offline'), null, 'a page', { format: 'other', floors: index.floors }, { format: index.format, floors: [] }, { format: index.format, floors: [null, { z: '7' }] }]) {
    files['whole-map.json'] = nothing;
    expect(await map.find()).toBe(false);
  }
  files['whole-map.json'] = index;
  expect(await map.find()).toBe(true);
  asked = [];
  expect(await map.find()).toBe(true);
  expect(asked).toEqual([]);
  expect([...readWholeMap(index)!]).toEqual([[7, 'seven.bin'], [8, 'eight.bin']]);

  vi.stubGlobal('createImageBitmap', undefined);
  expect(await createWholeMap('/set/').find()).toBe(false);
});

it('asks for the list of files once at a time, however often the map opens', async () => {
  const list = later<unknown>(), map = createWholeMap('/set/');
  files['whole-map.json'] = list.promise;
  const both = [map.find(), map.find()];
  list.arrive(index);
  expect(await Promise.all(both)).toEqual([true, true]);
  expect(asked).toEqual(['whole-map.json']);
});

it('gets only the floor in view and decodes only the parts in view', async () => {
  layer = createWholeMap('/set/').open(changed, failed);
  await settle();
  expect(asked).toEqual([]);
  layer.view(7, [key(1, 7), key(5, 7)]);
  await settle();
  expect(asked).toEqual(['whole-map.json', 'seven.bin']);
  expect([shown(0, 7), shown(1, 7), shown(5, 7)]).toEqual([null, 7, null]);
  expect(decode).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledOnce();
  layer.view(7, [key(0, 7), key(1, 7)]);
  await settle();
  expect([shown(0, 7), shown(1, 7)]).toEqual([7, 7]);
  expect(decode).toHaveBeenCalledTimes(2);
  expect(asked).toHaveLength(2);
  expect(failed).not.toHaveBeenCalled();
});

it('never shows the late answer for one floor on another, nor tells of its failure', async () => {
  for (const answer of [floorFile(7), new Error('broken off')]) {
    layer?.close();
    pictures = [];
    const seven = later<unknown>(), eight = later<unknown>();
    files['seven.bin'] = seven.promise; files['eight.bin'] = eight.promise;
    layer = createWholeMap('/set/').open(changed, failed);
    layer.view(7, [key(0, 7)]);
    await settle();
    layer.view(8, [key(0, 8)]);
    expect(signals['seven.bin']!.aborted).toBe(true);
    await settle();
    seven.arrive(answer);
    await settle();
    expect([shown(0, 7), shown(0, 8)]).toEqual([null, null]);
    eight.arrive(floorFile(8));
    await settle();
    expect([shown(0, 7), shown(0, 8)]).toEqual([null, 8]);
    expect(pictures.map(picture => picture.floor)).toEqual([8]);
    expect(failed).not.toHaveBeenCalled(); // Nobody waits for it any more.
  }
});

it('frees a picture that is decoded too late, and all others when the floor changes or the map closes', async () => {
  layer = createWholeMap('/set/').open(changed, failed);
  layer.view(7, [key(0, 7)]);
  await settle();
  const slow = later<Picture>(), late: Picture = { floor: 7, closed: false, close() { this.closed = true; } };
  decode.mockImplementationOnce(() => slow.promise);
  layer.view(7, [key(0, 7), key(1, 7)]);
  layer.view(8, [key(0, 8)]);
  expect(pictures[0].closed).toBe(true);
  await settle();
  changed.mockClear();
  slow.arrive(late);
  await settle();
  expect(late.closed).toBe(true);
  expect(changed).not.toHaveBeenCalled();
  expect([shown(1, 7), shown(0, 8)]).toEqual([null, 8]);
  layer.close();
  expect(pictures.every(picture => picture.closed)).toBe(true);
  expect(shown(0, 8)).toBeNull();
});

it('keeps a limited number of decoded parts, but always those in view', async () => {
  files['seven.bin'] = floorFile(7, 60);
  layer = createWholeMap('/set/').open(changed, failed);
  for (let from = 0; from < 60; from += 4) {
    const keys = [0, 1, 2, 3].map(i => key(from + i, 7));
    layer.view(7, keys);
    await settle();
    expect(keys.every(one => layer!.part(one))).toBe(true);
    expect(pictures.filter(picture => !picture.closed).length).toBeLessThanOrEqual(MAX_DECODED);
  }
  const many = Array.from({ length: 30 }, (_, i) => key(i, 7));
  layer.view(7, many);
  await settle();
  expect(many.every(one => layer!.part(one))).toBe(true);
  const done = decode.mock.calls.length;
  layer.view(7, many);
  await settle();
  expect(decode).toHaveBeenCalledTimes(done); // It does not go round and round.
  layer.view(7, many.slice(0, 2)); // Closer: nothing new is decoded, and what is too much goes all the same.
  expect(pictures.filter(picture => !picture.closed)).toHaveLength(MAX_DECODED);
  expect([shown(0, 7), shown(1, 7)]).toEqual([7, 7]);
});

it('says once that a floor does not load, and tries again on the next visit', async () => {
  layer = createWholeMap('/set/').open(changed, failed);
  for (const broken of [undefined, new Error('offline'), new Uint8Array(3), floorFile(7).subarray(0, 40)]) {
    failed.mockClear();
    files['seven.bin'] = broken;
    layer.view(7, [key(0, 7)]);
    await settle();
    layer.view(7, [key(0, 7)]);
    await settle();
    expect(failed).toHaveBeenCalledOnce();
    expect(shown(0, 7)).toBeNull();
    layer.view(8, [key(0, 8)]);
    await settle();
    expect(shown(0, 8)).toBe(8);
  }
  files['seven.bin'] = floorFile(7);
  layer.view(7, [key(0, 7)]);
  await settle();
  expect(shown(0, 7)).toBe(7);
});

it('finds the new names after the host changed its map', async () => {
  const map = createWholeMap('/set/');
  await map.find();
  files = { 'whole-map.json': { ...index, floors: [{ z: 7, file: 'new.bin' }] }, 'new.bin': floorFile(7) };
  layer = map.open(changed, failed);
  layer.view(7, [key(0, 7)]);
  await settle();
  expect(failed).toHaveBeenCalledOnce();
  layer.close();
  layer = map.open(changed, failed);
  layer.view(7, [key(0, 7)]);
  await settle();
  expect(shown(0, 7)).toBe(7);
});

it('shows the other parts when one is broken, and nothing where the map has no such floor', async () => {
  decode.mockImplementationOnce(async () => { throw new Error('broken picture'); });
  layer = createWholeMap('/set/').open(changed, failed);
  layer.view(7, [key(0, 7), key(1, 7)]);
  await settle();
  expect([shown(0, 7), shown(1, 7)]).toEqual([null, 7]);
  expect(failed).toHaveBeenCalledOnce();
  layer.view(3, [key(0, 3)]);
  await settle();
  expect(shown(0, 3)).toBeNull();
  expect(failed).toHaveBeenCalledOnce();
});
