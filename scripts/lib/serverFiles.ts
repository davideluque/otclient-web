import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parseOtb, type OtbFile } from '../../src/lib/otb';
import type { ServerData } from './serverRoles';

/** Files open at the same time; a data folder has thousands. */
const READ_BATCH = 32;

async function textFiles(dataDir: string, dir: string, extension: RegExp): Promise<ServerData['scripts']> {
  const entries = await readdir(join(dataDir, dir), { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && extension.test(entry.name)).map((entry) => join(entry.parentPath, entry.name));
  const out: ServerData['scripts'] = [];
  for (let i = 0; i < files.length; i += READ_BATCH) {
    out.push(...await Promise.all(files.slice(i, i + READ_BATCH).map(async (file) =>
      ({ path: relative(dataDir, file).split(sep).join('/'), text: await readFile(file, 'utf8') }))));
  }
  return out;
}

export async function readOtb(path: string): Promise<OtbFile> {
  return parseOtb(new Uint8Array(await readFile(path)).buffer, { spriteHashes: true });
}

export async function readServerData(dataDir: string): Promise<{ otb: OtbFile; data: ServerData }> {
  return {
    otb: await readOtb(join(dataDir, 'items/items.otb')),
    data: {
      itemsXml: await readFile(join(dataDir, 'items/items.xml'), 'utf8'),
      scripts: [...await textFiles(dataDir, 'lib', /\.lua$/), ...await textFiles(dataDir, 'scripts', /\.lua$/)],
    },
  };
}

/** Outfit ids the server's scripts and XML files mention, mounts included. */
export async function readLookTypes(dataDir: string): Promise<Set<number>> {
  const types = new Set<number>();
  for (const { path, text } of await textFiles(dataDir, '.', /\.(lua|xml)$/)) {
    for (const match of text.matchAll(/look_?type\s*=\s*"?(\d+)/gi)) types.add(Number(match[1]));
    if (path.endsWith('.xml')) for (const match of text.matchAll(/<look\b[^>]*?\stype\s*=\s*["'](\d+)/gi)) types.add(Number(match[1]));
    if (path.endsWith('mounts.xml')) for (const match of text.matchAll(/clientid="(\d+)"/gi)) types.add(Number(match[1]));
  }
  types.delete(0);
  return types;
}
