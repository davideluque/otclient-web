// The output folder of an asset set: private, and never inside a git work tree.

import { chmod, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { WebAssetManifest } from './webAssets';

/** The git work tree `dir` is (or would be) in, or null. */
export async function gitWorkTreeOf(dir: string): Promise<string | null> {
  let existing = resolve(dir);
  while (!existsSync(existing)) existing = dirname(existing);
  // Follow links, so a link that leads into a repository counts too.
  for (let at = await realpath(existing); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (at === dirname(at)) return null;
  }
}

export class OutputRefused extends Error {}

export interface AssetOutput {
  emit: (name: string, bytes: Uint8Array) => Promise<void>;
  /** Drop the files only the replaced set used. */
  finish: () => Promise<void>;
  bytesWritten: () => number;
}

const SET_FILE = /^(?:things-\w+\.dat|items-\w+\.json|sheet-\w+\.png)$/;

export async function openAssetOutput(dir: string, force: boolean): Promise<AssetOutput> {
  const workTree = await gitWorkTreeOf(dir);
  if (workTree) throw new OutputRefused(`${resolve(dir)} is inside the git work tree ${workTree}. Choose a folder outside of it.`);
  const manifestPath = join(dir, 'manifest.json');
  let previous: string[] = [];
  if (existsSync(manifestPath)) {
    if (!force) throw new OutputRefused(`${resolve(dir)} already holds an asset set. Pass --force to replace it.`);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Partial<WebAssetManifest>;
    if (manifest.format !== 'otc-web-1') throw new OutputRefused(`${manifestPath} belongs to something else; not touching it.`);
    previous = [manifest.things, manifest.items, ...manifest.sheets?.files ?? []]
      .filter((name): name is string => typeof name === 'string' && basename(name) === name && SET_FILE.test(name));
  }
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
    await chmod(dir, 0o700);
  }
  const written = new Set<string>();
  let bytes = 0;
  return {
    emit: async (name, content) => {
      await writeFile(join(dir, name), content, { mode: 0o600 });
      if (!written.has(name)) bytes += content.length;
      written.add(name);
    },
    finish: async () => {
      for (const name of previous) if (!written.has(name)) await rm(join(dir, name), { force: true });
    },
    bytesWritten: () => bytes,
  };
}

export async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isDirectory(), () => false);
}
