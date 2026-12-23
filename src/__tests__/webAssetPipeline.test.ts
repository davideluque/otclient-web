// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { buildPlaceholderAssets } from '../../scripts/lib/placeholderAssets';
import { createAssetPipeline, type AssetPipelineDeps } from '../lib/jamera/assetPipeline';
import type { SpriteAtlas } from '../lib/spriteAtlas';

const { things, sprites } = buildPlaceholderAssets();
const ID_LISTS = ['floorChange', 'stairs', 'ladders', 'doors', 'closedDoors', 'food', 'scripted', 'distRead', 'useRead', 'useable', 'moveable'];
const ITEMS = JSON.stringify({
  format: 'otc-web-items-1', names: {}, ...Object.fromEntries(ID_LISTS.map((field) => [field, []])),
});
const files = Array.from({ length: Math.ceil(sprites.length / 256) }, (_, i) => `sheet-${i}.png`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function pipelineWith(over: Partial<AssetPipelineDeps> = {}) {
  const autoload = vi.fn<AssetPipelineDeps['autoload']>(async () => false);
  const loadWebSet = vi.fn<NonNullable<AssetPipelineDeps['loadWebSet']>>(async (base, onProgress) => {
    onProgress({ loadedBytes: 1e6, totalBytes: 2e6 });
    return { base, things: things.buffer, items: ITEMS, spriteCount: sprites.length, sheets: files };
  });
  const pipeline = createAssetPipeline({
    autoload, loadWebSet, prepareWireData: () => { throw new Error('unused'); },
    buildAtlas: () => { throw new Error('unused'); }, assetsDir: 'assets/860', datVersion: 860, ...over,
  });
  return { pipeline, autoload, loadWebSet };
}

it('opens a set whose sprites load on demand, telling the login screen how far it is', async () => {
  const { pipeline, autoload } = pipelineWith();
  const progress: string[] = [];
  pipeline.onProgress((text) => progress.push(text));
  pipeline.load();
  await pipeline.ready();
  expect(progress).toEqual(['Loading game assets… 1.0 of 2.0 MB', 'Reading game assets…']);
  expect(pipeline.atlas?.stream).toBeDefined();
  expect(pipeline.atlas?.stream?.stats.sheetsLoaded).toBe(0);
  expect(autoload).not.toHaveBeenCalled();
});

it('uses the classic files when the folder has no such set', async () => {
  const { pipeline, autoload } = pipelineWith({ loadWebSet: async () => null });
  pipeline.load();
  await expect(pipeline.ready()).rejects.toThrow();
  expect(autoload).toHaveBeenCalledTimes(1);
});

it('never looks for one with 7.6 files', async () => {
  const atlas = { atlasTextures: { pages: new Map() }, layout: new Map() } as unknown as SpriteAtlas;
  const { pipeline, loadWebSet } = pipelineWith({
    datVersion: 760, buildAtlas: () => atlas,
    prepareWireData: () => ({}) as ReturnType<NonNullable<AssetPipelineDeps['prepareWireData']>>,
    autoload: async (_keys, callbacks) => {
      await callbacks.startApp({ dat: new ArrayBuffer(4), spr: new ArrayBuffer(4), otb: new ArrayBuffer(4) });
      return true;
    },
  });
  pipeline.load();
  await pipeline.ready();
  await settle();
  expect(loadWebSet).not.toHaveBeenCalled();
  expect(pipeline.atlas).toBe(atlas);
});

it('names a damaged file, and a retry works', async () => {
  let damaged = true;
  const { pipeline } = pipelineWith({
    loadWebSet: async (base) => ({
      base, things: damaged ? things.buffer.slice(0, 40) : things.buffer, items: ITEMS, spriteCount: sprites.length, sheets: files,
    }),
  });
  pipeline.load();
  await expect(pipeline.ready()).rejects.toThrow(/things/);
  damaged = false;
  pipeline.load();
  await expect(pipeline.ready()).resolves.toBeUndefined();
});
