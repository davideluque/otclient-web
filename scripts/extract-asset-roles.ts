// npm run assets:roles -- <server data dir> <out.json>
//
// Writes what the client needs to know about a server's items (stairs,
// doors, food, names...) as JSON keyed by client id. Local files only.
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parseOtb } from '../src/lib/otb';
import type { IdRanges } from '../src/lib/jamera/itemKnowledge';
import { extractRoles, type ServerScript } from './lib/serverRoles';

const [dataDir, outFile] = process.argv.slice(2);
if (!dataDir || !outFile) {
  console.error('Usage: npm run assets:roles -- <server data dir> <out.json>');
  process.exit(2);
}

async function luaFiles(dir: string): Promise<ServerScript[]> {
  const entries = await readdir(join(dataDir, dir), { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile() && entry.name.endsWith('.lua')).map(async (entry) => {
    const file = join(entry.parentPath, entry.name);
    return { path: relative(dataDir, file).split(sep).join('/'), text: await readFile(file, 'utf8') };
  }));
}

const otb = parseOtb(new Uint8Array(await readFile(join(dataDir, 'items/items.otb'))).buffer);
const { json, unresolved } = extractRoles({
  itemsXml: await readFile(join(dataDir, 'items/items.xml'), 'utf8'),
  scripts: [...await luaFiles('lib'), ...await luaFiles('scripts')],
}, otb);
await writeFile(outFile, JSON.stringify(json) + '\n');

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
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`\nAdded "roles" to ${manifestPath}`);
  }
}
