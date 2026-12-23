// npm run assets:placeholder -- [<items.otb or server data dir>] <out dir> [--force]
//
// A generated flat-colour asset set (docs/assets-860.md) for testing without
// game files. With a server data dir it also knows stairs, doors, food and names.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openAssetOutput, isDirectory, OutputRefused } from './lib/assetOutput';
import { buildPlaceholderAssets, SAMPLE_ITEMS } from './lib/placeholderAssets';
import { readOtb, readServerData } from './lib/serverFiles';
import { extractRoles, type ServerData } from './lib/serverRoles';
import { packWebAssets } from './lib/webAssets';
import { otbFromItems, type OtbFile } from '../src/lib/otb';

const args = process.argv.slice(2);
const paths = args.filter((arg) => arg !== '--force');
const outDir = paths.pop();
const [source] = paths;
if (!outDir || paths.length > 1 || (source && !existsSync(source))) {
  console.error('Usage: npm run assets:placeholder -- [<items.otb or server data dir>] <out dir> [--force]');
  process.exit(2);
}
try {
  const sourceIsDir = source !== undefined && await isDirectory(source);
  const output = await openAssetOutput(outDir, args.includes('--force'), sourceIsDir ? [source] : []);
  let otb: OtbFile = otbFromItems(SAMPLE_ITEMS);
  let data: ServerData = { itemsXml: '<items/>', scripts: [] };
  if (sourceIsDir) ({ otb, data } = await readServerData(source));
  else if (source) otb = await readOtb(source);
  const { things, sprites } = buildPlaceholderAssets(otb.items);
  await packWebAssets({
    things, items: extractRoles(data, otb).json, spriteCount: sprites.length,
    readCell: (id) => sprites[id - 1], emit: output.emit,
  });
  await output.finish();
  console.log(`Wrote placeholder assets for ${otb.items.length} items to ${join(resolve(outDir))} `
    + `(${sprites.length} sprites, ${(output.bytesWritten() / 1e6).toFixed(1)} MB).`);
} catch (error) {
  if (!(error instanceof OutputRefused)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
