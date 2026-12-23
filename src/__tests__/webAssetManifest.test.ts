import { afterEach, expect, it, vi } from 'vitest';
import { loadWebAssetSet, parseWebManifest, progressText } from '../lib/webAssets/manifest';

const manifest = {
  format: 'otc-web-1', things: 'things-1.dat', items: 'items-1.json',
  sheets: { cell: 32, columns: 16, rows: 16, count: 2, spriteCount: 300, files: ['a.png', 'b.png'] },
};

afterEach(() => { vi.unstubAllGlobals(); });

function serve(files: Record<string, () => Response>) {
  const fetched = vi.fn(async (url: string) => files[url.split('/').pop()!]?.() ?? new Response('', { status: 404 }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

it('reads a manifest, passes on other formats and refuses damaged ones', () => {
  expect(parseWebManifest(manifest)).toEqual({
    things: 'things-1.dat', items: 'items-1.json', spriteCount: 300, sheets: ['a.png', 'b.png'],
  });
  expect(parseWebManifest({ files: ['Tibia.dat'] })).toBeNull();
  expect(parseWebManifest(null)).toBeNull();
  for (const bad of [
    { ...manifest, things: undefined },
    { ...manifest, things: '../secret.dat' },
    { ...manifest, sheets: { ...manifest.sheets, cell: 64 } },
    { ...manifest, sheets: { ...manifest.sheets, spriteCount: 900 } },
    { ...manifest, sheets: { ...manifest.sheets, files: ['https://elsewhere.example/a.png', 'b.png'] } },
  ]) expect(() => parseWebManifest(bad)).toThrow(/Asset manifest/);
});

it('fetches the manifest, things and items files, no sheet, and reports real progress', async () => {
  const fetched = serve({
    'manifest.json': () => Response.json(manifest),
    'things-1.dat': () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-length': '3' } }),
    'items-1.json': () => new Response('{}', { headers: { 'content-length': '2' } }),
  });
  const progress = vi.fn();
  const set = await loadWebAssetSet('/assets/860', progress);
  expect(fetched.mock.calls.map(([url]) => url)).toEqual([
    '/assets/860/manifest.json', '/assets/860/things-1.dat', '/assets/860/items-1.json',
  ]);
  expect([...new Uint8Array(set!.things)]).toEqual([1, 2, 3]);
  expect(set).toMatchObject({ items: '{}', spriteCount: 300, sheets: ['a.png', 'b.png'] });
  expect(progress).toHaveBeenLastCalledWith({ loadedBytes: 5, totalBytes: 5 });
});

it('finds nothing without a manifest, and fails when a named file is missing', async () => {
  serve({});
  expect(await loadWebAssetSet('/assets/860')).toBeNull();
  serve({ 'manifest.json': () => Response.json(manifest) });
  await expect(loadWebAssetSet('/assets/860')).rejects.toThrow('Could not load things-1.dat (HTTP 404)');
});

it('claims no total when the server does not give one', () => {
  expect(progressText({ loadedBytes: 1_500_000, totalBytes: 5_500_000 })).toBe('Loading game assets… 1.5 of 5.5 MB');
  expect(progressText({ loadedBytes: 1_500_000, totalBytes: null })).toBe('Loading game assets… 1.5 MB');
});
