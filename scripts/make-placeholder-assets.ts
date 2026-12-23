// npm run assets:placeholder -- <items.otb> <out dir> [--force]
//
// Generated flat-colour Tibia.dat / Tibia.spr for testing against a server
// whose real client files are not available. Reads and writes local files only.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseOtb } from '../src/lib/otb';
import { buildPlaceholderAssets } from './lib/placeholderAssets';

const args = process.argv.slice(2);
const force = args.includes('--force');
const [otbPath, outDir] = args.filter((arg) => arg !== '--force');
if (!otbPath || !outDir) {
  console.error('Usage: npm run assets:placeholder -- <items.otb> <out dir> [--force]');
  process.exit(2);
}
const file = (name: string) => resolve(outDir, name);
const existing = ['Tibia.dat', 'Tibia.spr', 'items.otb', 'manifest.json'].filter((name) => existsSync(file(name)));
if (existing.length > 0 && !force) {
  console.error(`${resolve(outDir)} already has ${existing.join(', ')}. Pass --force to overwrite.`);
  process.exit(1);
}
const otbBytes = new Uint8Array(await readFile(otbPath));
const otb = parseOtb(otbBytes.buffer, { spriteHashes: true });
const { dat, spr, spriteCount } = buildPlaceholderAssets(otb);
await mkdir(outDir, { recursive: true });
await writeFile(file('Tibia.dat'), dat);
await writeFile(file('Tibia.spr'), spr);
await writeFile(file('items.otb'), otbBytes);
await writeFile(file('manifest.json'), JSON.stringify({ files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } }, null, 2) + '\n');
console.log(`Wrote placeholder assets for ${otb.items.length} items to ${resolve(outDir)} (${spriteCount} sprites, `
  + `dat ${(dat.length / 1e6).toFixed(1)} MB, spr ${(spr.length / 1e6).toFixed(1)} MB).`);
