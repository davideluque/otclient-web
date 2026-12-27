// The output folder of an asset set: private, and never inside a git work tree.

import { chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { WebAssetManifest } from './webAssets';

/** `dir` without symbolic links, also when its last parts do not exist yet. */
async function realTarget(dir: string): Promise<string> {
  const target = resolve(dir);
  let existing = target;
  while (!existsSync(existing)) existing = dirname(existing);
  return join(await realpath(existing), relative(existing, target));
}

/** Whether `dir` is `parent` or below it, wherever links lead. */
export async function isInside(dir: string, parent: string): Promise<boolean> {
  const path = relative(await realTarget(parent), await realTarget(dir));
  return !isAbsolute(path) && path.split(sep)[0] !== '..';
}

/** The git work tree `dir` is (or would be) in, or null. */
export async function gitWorkTreeOf(dir: string): Promise<string | null> {
  // Follow links, so a link that leads into a repository counts too.
  for (let at = await realTarget(dir); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (at === dirname(at)) return null;
  }
}

export class OutputRefused extends Error {}

/** Refuses a folder or file inside a git work tree or inside one of the `sources`. */
export async function checkOutput(path: string, sources: readonly string[]): Promise<void> {
  for (const source of sources) {
    if (await isInside(path, source)) throw new OutputRefused(`${resolve(path)} is inside ${resolve(source)}, which is only read.`);
  }
  const workTree = await gitWorkTreeOf(path);
  if (workTree) throw new OutputRefused(`${resolve(path)} is inside the git work tree ${workTree}. Choose a folder outside of it.`);
}

/** Only the owner can read the file, and it is never there half-written. */
export async function writePrivateFile(path: string, content: Uint8Array | string): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.tmp`);
  try {
    // Left by an interrupted run, or a link: written through, it would lead anywhere.
    await rm(temporary, { force: true });
    await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export interface AssetOutput {
  emit: (name: string, bytes: Uint8Array) => Promise<void>;
  /** Drop the files only the replaced set used. */
  finish: () => Promise<void>;
  bytesWritten: () => number;
}

const SET_FILE = /^(?:things-\w+\.dat|items-\w+\.json|sheet-\w+\.png)$/;

/** Whether the file is already there; an interrupted copy can leave a cut-off one. */
async function hasContent(path: string, content: Uint8Array): Promise<boolean> {
  const info = await stat(path).catch(() => null);
  return info?.size === content.length && (await readFile(path)).equals(content);
}

/** Replaces a set without a moment in which its manifest names a missing or half-written file. */
export async function openAssetOutput(dir: string, force: boolean, sources: readonly string[]): Promise<AssetOutput> {
  await checkOutput(dir, sources);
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
      const path = join(dir, name);
      if (!SET_FILE.test(name) || !await hasContent(path, content)) await writePrivateFile(path, content);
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
