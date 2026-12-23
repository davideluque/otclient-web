// npm run assets:roles -- <server data dir> <out.json>
//
// Writes what the client needs to know about a server's items (stairs,
// doors, food, names...) as JSON keyed by client id. Local files only.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { IdRanges } from '../src/lib/jamera/itemKnowledge';
import { checkOutput, isDirectory, OutputRefused, writePrivateFile } from './lib/assetOutput';
import { readServerData } from './lib/serverFiles';
import { extractRoles } from './lib/serverRoles';

const [dataDir, outFile] = process.argv.slice(2);
if (!outFile || !await isDirectory(dataDir)) {
  console.error('Usage: npm run assets:roles -- <server data dir> <out.json>');
  process.exit(2);
}

try {
  await checkOutput(outFile, [dataDir]);
} catch (error) {
  if (!(error instanceof OutputRefused)) throw error;
  console.error(error.message);
  process.exit(1);
}
const { otb, data } = await readServerData(dataDir);
const { json, unresolved } = extractRoles(data, otb);
await writePrivateFile(outFile, JSON.stringify(json) + '\n');

const size = (ids: IdRanges) => ids.reduce<number>((sum, id) => sum + (Array.isArray(id) ? id[1] - id[0] + 1 : 1), 0);
for (const [key, value] of Object.entries(json)) {
  if (Array.isArray(value)) console.log(`${key.padEnd(12)} ${size(value)}`);
}
console.log(`${'names'.padEnd(12)} ${Object.keys(json.names).length}`);
if (unresolved.length > 0) {
  console.log(`\nNot extracted, their ids are only known while the server runs:\n  ${unresolved.join('\n  ')}`);
}

const manifestPath = join(dirname(resolve(outFile)), 'manifest.json');
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { files?: Record<string, string> };
  if (manifest.files) {
    manifest.files.roles = basename(outFile);
    await writePrivateFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`\nAdded "roles" to ${manifestPath}`);
  }
}
