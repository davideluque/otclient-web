// Makes the small spell pictures of the game from the painted originals (docs/spell-pictures.md):
//   node scripts/make-spell-pictures.mjs <folder with the originals, 256x256 PNG>
/* global console, process */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp'; // Comes with wrangler.

// A hotkey is 194 pixels wide on a phone with 3 pixels per CSS pixel, and 219 on a 4K screen.
const SIZE = 192, QUALITY = 75;
const from = process.argv[2], to = join(import.meta.dirname, '../public/assets/spells');
if (!from) throw new Error('Which folder has the originals?');

let bytes = 0;
const names = readdirSync(from).filter(name => name.endsWith('.png'));
for (const name of names) {
  const file = join(to, name.replace(/png$/, 'webp'));
  await sharp(join(from, name)).resize(SIZE, SIZE).webp({ quality: QUALITY, effort: 6, smartSubsample: true }).toFile(file);
  bytes += statSync(file).size;
}
console.log(`${names.length} pictures, ${bytes} bytes`);
