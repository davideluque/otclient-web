// npm run spells -- <server data dir> <out.ts> "<server name>"
//
// Makes a server's list of spells (words, level, mana, vocations...) from its
// Lua scripts, for example src/lib/net/8.6/spells.ts. The server is only read.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { readSpells, spellFile } from './lib/spellScripts';

const [dataDir, outFile, server] = process.argv.slice(2);
if (!server) {
  console.error('Usage: npm run spells -- <server data dir> <out.ts> "<server name>"');
  process.exit(2);
}
const folder = join(dataDir, 'scripts/spells');
const paths = (await readdir(folder, { recursive: true })).filter(path => path.endsWith('.lua')).sort();
const spells = readSpells(await Promise.all(paths.map(async path => ({
  path: path.replaceAll('\\', '/'), text: await readFile(join(folder, path), 'utf8'),
}))));
const up = relative(dirname(resolve(outFile)), resolve(import.meta.dirname, '../src/lib')).replaceAll('\\', '/') + '/';
await writeFile(outFile, spellFile(spells, server, up));
console.log(`${spells.length} spells written to ${outFile}`);
