import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseDat } from '../src/lib/dat';
import { parseOtb } from '../src/lib/otb';
import { parseOtbm } from '../src/lib/otbm';
import { parseSpr } from '../src/lib/spr';

const directory = resolve(process.argv[2] ?? 'public/assets/760');
const manifest = JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8'));
for (const [key, parse] of Object.entries({ dat: parseDat, spr: parseSpr, otb: parseOtb, otbm: parseOtbm })) {
  const name = manifest.files[key];
  try {
    const bytes = await readFile(resolve(directory, name));
    parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    console.log(name + ' passed');
  } catch (error) {
    console.error(name + ': ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}
