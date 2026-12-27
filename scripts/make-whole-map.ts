// npm run assets:whole-map -- <converted set> <map .otbm> [items.otb]
//
// Writes the colours of the server's map into the converted 8.60 set, for the button "Show whole map" (#957).
// Local files only; the output is private. Needs items.otb where the map's item numbers are the server's own.
import { readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseThings } from '../src/lib/dat';
import { subTypeServerIds } from '../src/lib/otb';
import { checkOutput, isDirectory, OutputRefused, writePrivateFile } from './lib/assetOutput';
import { readOtb } from './lib/serverFiles';
import type { WebAssetManifest } from './lib/webAssets';
import { makeWholeMap } from './lib/wholeMap';
import { WHOLE_MAP, type WholeMapFile } from '../src/lib/wholeMap';

const [assetDir, mapFile, itemsFile, ...rest] = process.argv.slice(2);
if (!mapFile || rest.length > 0 || !await isDirectory(assetDir)) {
  console.error('Usage: npm run assets:whole-map -- <converted set> <map .otbm> [items.otb]');
  process.exit(2);
}
/** The files of the map that is in the set now. */
async function floorFiles(): Promise<string[]> {
  try {
    const { floors } = JSON.parse(await readFile(join(assetDir, WHOLE_MAP), 'utf8')) as WholeMapFile;
    return floors.map(({ file }) => file).filter(file => /^whole-map-\d+-[0-9a-f]{16}\.bin$/.test(file));
  } catch { return []; }
}
try {
  const sources = [mapFile, ...itemsFile ? [itemsFile] : []];
  // The folder of the file, and the one a link leads to.
  await checkOutput(assetDir, [...sources, ...await Promise.all(sources.map(file => realpath(file)))].map(file => dirname(resolve(file))));
  // Only these go at the end: another run at the same time keeps its own files.
  const before = await floorFiles();
  const manifest = JSON.parse(await readFile(join(assetDir, 'manifest.json'), 'utf8')) as WebAssetManifest;
  const things = new Map(parseThings(new Uint8Array(await readFile(join(assetDir, manifest.things))).buffer).items.map(thing => [thing.id, thing]));
  const items = itemsFile ? await readOtb(itemsFile) : undefined;
  let bytes = 0;
  const { floors } = await makeWholeMap({
    map: new Uint8Array(await readFile(mapFile)).buffer, things,
    otb: items && { clientIds: new Map(items.items.map(item => [item.serverId, item.clientId])), subTypeItemIds: subTypeServerIds(items) },
  }, async (name, content) => {
    bytes += content.length;
    await writePrivateFile(join(assetDir, name), content);
  });
  for (const name of before) if (!floors.some(({ file }) => file === name)) await rm(join(assetDir, name), { force: true });
  console.log(`${resolve(assetDir)}: ${floors.length} floors, ${Math.round(bytes / 1024)} KB`);
} catch (error) {
  if (!(error instanceof OutputRefused)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
