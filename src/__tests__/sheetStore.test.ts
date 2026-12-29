import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SheetPriority, SheetStore, type LoadedSheet, type SheetStoreDeps } from '../lib/webAssets/sheetStore';

const { Visible, OtherFloor, Ahead, Likely } = SheetPriority;

interface Request { sheet: number; resolve: () => void; reject: () => void }

function harness(over: Partial<SheetStoreDeps> = {}) {
  const requests: Request[] = [];
  const frames: Array<() => void> = [];
  const uploaded: number[] = [];
  const released: number[] = [];
  const closed: number[] = [];
  const inUse = new Set<number>();
  const store = new SheetStore({
    count: 100,
    limits: { textures: 50, images: 50, poseBytes: 0 },
    load: (sheet) => new Promise<LoadedSheet>((resolve, reject) => {
      requests.push({
        sheet, reject: () => reject(new Error('HTTP 503')),
        resolve: () => resolve({ image: { close: () => closed.push(sheet) } as unknown as ImageBitmap, bytes: 1000 }),
      });
    }),
    upload: (sheet) => uploaded.push(sheet),
    release: (sheet) => released.push(sheet),
    inUse: () => inUse,
    nextFrame: (callback) => frames.push(callback),
    ...over,
  });
  return {
    store, requests, uploaded, released, closed, inUse,
    asked: () => requests.map((r) => r.sheet),
    frame: () => frames.splice(0).forEach((run) => run()),
    pendingFrames: () => frames.length,
    /** Answer everything asked for so far, and what that starts. */
    async settle() {
      await flush();
      for (let i = 0; i < requests.length; i++) {
        requests[i].resolve();
        await flush();
      }
      requests.length = 0;
    },
  };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('asks for a sheet once, and uploads it only when uploads may start', async () => {
  const h = harness();
  for (let i = 0; i < 5; i++) h.store.wantTexture(3, Visible);
  await flush();
  h.store.wantTexture(3, Visible);
  await flush();
  expect(h.asked()).toEqual([3]);
  h.requests[0].resolve();
  await flush();
  expect(h.pendingFrames()).toBe(0);
  h.store.allowUploads();
  h.frame();
  expect(h.uploaded).toEqual([3]);
  // Nothing needs the decoded copy any more.
  expect(h.closed).toEqual([3]);
  h.store.wantTexture(3, Visible);
  await flush();
  expect(h.asked()).toEqual([3]);
});

it('loads what is on screen first, however late it was asked for, on a bounded number of connections', async () => {
  const h = harness();
  [10, 11, 12].forEach((s) => h.store.wantTexture(s, Likely));
  [20, 21].forEach((s) => h.store.wantTexture(s, Ahead));
  [30, 31].forEach((s) => h.store.wantTexture(s, OtherFloor));
  [40, 41, 42, 43].forEach((s) => h.store.wantTexture(s, Visible));
  await flush();
  expect(h.asked()).toEqual([40, 41, 42, 43, 30]);
  h.requests[0].resolve();
  await flush();
  expect(h.asked()).toEqual([40, 41, 42, 43, 30, 31]);
  // Background work waits until it would leave connections free.
  h.requests[1].resolve();
  h.requests[2].resolve();
  h.requests[3].resolve();
  await flush();
  expect(h.asked()).toHaveLength(6);
  h.requests[4].resolve();
  await flush();
  expect(h.asked().slice(6)).toEqual([20]);
});

it('uploads a few sheets per frame, the most urgent first', async () => {
  const h = harness();
  h.store.allowUploads();
  h.store.wantTexture(1, Likely);
  [2, 3, 4].forEach((s) => h.store.wantTexture(s, Visible));
  await h.settle();
  h.frame();
  expect(h.uploaded).toEqual([2, 3]);
  h.frame();
  expect(h.uploaded).toEqual([2, 3, 4, 1]);
  expect(h.pendingFrames()).toBe(0);
});

it('uploads more per frame until the first picture is complete', async () => {
  let starting = true;
  const h = harness({ starting: () => starting, now: () => 0 });
  h.store.allowUploads();
  for (let s = 0; s < 12; s++) h.store.wantTexture(s, Visible);
  await h.settle();
  h.frame();
  expect(h.uploaded).toHaveLength(8);
  starting = false;
  h.frame();
  expect(h.uploaded).toHaveLength(10);
});

it('stops uploading when a frame has taken its time', async () => {
  let now = 0;
  const uploaded: number[] = [];
  const h = harness({ now: () => now, upload: (sheet) => { uploaded.push(sheet); now += 5; } });
  h.store.allowUploads();
  h.store.wantTexture(1, Visible);
  h.store.wantTexture(2, Visible);
  await h.settle();
  h.frame();
  expect(uploaded).toEqual([1]);
  h.frame();
  expect(uploaded).toEqual([1, 2]);
});

it('retries a failed sheet with growing pauses and reports a stuck one once', async () => {
  const onStuck = vi.fn();
  const h = harness({ onStuck });
  h.store.wantTexture(7, Visible);
  await flush();
  for (const pause of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    const before = h.requests.length;
    h.requests[before - 1].reject();
    await flush();
    h.store.wantTexture(7, Visible);
    await vi.advanceTimersByTimeAsync(pause - 1);
    expect(h.requests).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.requests).toHaveLength(before + 1);
  }
  expect(onStuck).toHaveBeenCalledTimes(1);
  expect(h.store.stats.failures).toBe(7);
  // A failing sheet does not hold up the others.
  h.store.wantTexture(8, Visible);
  await flush();
  expect(h.asked()).toContain(8);
});

it('evicts the least recently used sheets over the cap, never one in use', async () => {
  const h = harness({ limits: { textures: 8, images: 50, poseBytes: 0 } });
  h.store.allowUploads();
  for (let s = 0; s < 8; s++) h.store.wantTexture(s, Visible);
  await h.settle();
  while (h.pendingFrames()) h.frame();
  h.store.wantTexture(0, Visible); // used again
  h.inUse.add(1).add(2);
  h.store.wantTexture(20, Visible);
  await h.settle();
  h.frame();
  expect(h.released).toEqual([3, 4]);
  expect(h.store.stats).toMatchObject({ textures: 7, evictions: 2, peakTextures: 9 });
  // An evicted sheet loads again when it is needed.
  h.store.wantTexture(3, Visible);
  await flush();
  expect(h.asked()).toEqual([3]);
});

it('goes over the cap rather than drop what is on screen', async () => {
  const h = harness({ limits: { textures: 2, images: 50, poseBytes: 0 } });
  h.store.allowUploads();
  for (let s = 0; s < 5; s++) { h.store.wantTexture(s, Visible); h.inUse.add(s); }
  await h.settle();
  while (h.pendingFrames()) h.frame();
  expect(h.released).toEqual([]);
  expect(h.store.stats.textures).toBe(5);
});

it('forgets waiting requests of an old view, but not images or likely sheets', async () => {
  const h = harness();
  [1, 2, 3, 4, 5].forEach((s) => h.store.wantTexture(s, Visible));
  await flush(); // all connections busy
  h.store.wantTexture(10, Visible);
  h.store.wantTexture(11, Visible);
  h.store.wantTexture(12, Likely);
  const drawn = vi.fn();
  h.store.withImages([13], Ahead, drawn);
  await flush();
  h.store.refresh(() => h.store.wantTexture(11, Visible));
  await h.settle();
  expect(drawn).toHaveBeenCalledTimes(1);
  h.store.wantTexture(10, Visible);
  await flush();
  expect(h.asked()).toEqual([10]);
});

it('hands out images once all of them are there, and keeps them until then', async () => {
  const h = harness({ limits: { textures: 50, images: 1, poseBytes: 0 } });
  const seen: boolean[] = [];
  h.store.withImages([1, 2, 3], Visible, () => seen.push([1, 2, 3].every((s) => h.store.image(s) !== null)));
  await h.settle();
  expect(seen).toEqual([true]);
  // Over the cap of one again, the oldest are closed.
  h.store.withImages([4], Visible, () => {});
  await h.settle();
  expect(h.store.stats.images).toBe(1);
  expect(h.store.image(4)).not.toBeNull();
  expect(h.closed).toEqual([1, 2, 3]);
});

it('replaces a pending draw and releases the sheets it was holding', async () => {
  const h = harness({ limits: { textures: 50, images: 1, poseBytes: 0 } });
  const destination = {}, stale = vi.fn(), latest = vi.fn();
  h.store.withImages([1, 2], Ahead, stale, destination);
  await flush();
  h.requests[0].resolve();
  await flush();
  h.store.withImages([3], Ahead, latest, destination);
  await flush();
  h.requests[2].resolve();
  await flush();
  expect(latest).toHaveBeenCalledOnce();
  expect(h.closed).toEqual([1]);
  h.requests[1].resolve();
  await flush();
  expect(stale).not.toHaveBeenCalled();
});

it('drops obsolete sheet requests but keeps those shared with another picture', async () => {
  const h = harness();
  const destination = {}, other = vi.fn(), latest = vi.fn();
  h.store.withImages([1, 2], Ahead, vi.fn(), destination);
  h.store.withImages([2], Ahead, other, {});
  h.store.withImages([3], Ahead, latest, destination);
  await flush();
  expect(h.asked()).toEqual([2, 3]);
  await h.settle();
  expect(other).toHaveBeenCalledOnce();
  expect(latest).toHaveBeenCalledOnce();
});

it('runs jobs in order of urgency within the frame budget', () => {
  let now = 0;
  const onJobs = vi.fn();
  const h = harness({ now: () => now, onJobs });
  const ran: string[] = [];
  const job = (name: string) => () => { ran.push(name); now += 2; };
  h.store.addJob(Likely, job('later'));
  h.store.addJob(Visible, job('a'));
  h.store.addJob(Visible, job('b'));
  h.frame();
  expect(ran).toEqual(['a', 'b']);
  h.frame();
  expect(ran).toEqual(['a', 'b', 'later']);
  expect(onJobs).toHaveBeenCalledTimes(2);
});

it('ignores sheets the set does not have', async () => {
  const h = harness();
  h.store.wantTexture(-1, Visible);
  h.store.wantTexture(100, Visible);
  const drawn = vi.fn();
  h.store.withImages([5000], Visible, drawn);
  await flush();
  expect(h.asked()).toEqual([]);
  expect(drawn).toHaveBeenCalled();
});

it('stops fetching textures while uploads stand still, and goes on as they free images', async () => {
  const h = harness({ limits: { textures: 200, images: 8, poseBytes: 0 }, count: 200 });
  for (let s = 0; s < 60; s++) h.store.wantTexture(s, Visible);
  await h.settle();
  expect(h.store.stats.images).toBe(8);
  // Creature pictures do not wait for uploads.
  const drawn = vi.fn();
  h.store.withImages([100], Visible, drawn);
  await h.settle();
  expect(drawn).toHaveBeenCalled();
  h.store.allowUploads();
  let most = 0;
  while (h.pendingFrames()) {
    h.frame();
    await h.settle();
    most = Math.max(most, h.store.stats.images);
  }
  expect(most).toBeLessThanOrEqual(9);
  expect(h.uploaded).toHaveLength(60);
});

it('does not spin while it waits for uploads', async () => {
  const h = harness({ limits: { textures: 200, images: 2, poseBytes: 0 } });
  for (let s = 0; s < 6; s++) h.store.wantTexture(s, Visible);
  await h.settle();
  expect(vi.getTimerCount()).toBe(0);
});
