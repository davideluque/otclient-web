// Loads the three files an `otc-web-1` asset set needs up front
// (docs/assets-860.md). The sprite sheets follow on demand: sheetStore.ts.

import { ParseError } from '../parseError';

export const SHEET_CELL = 32;
export const SHEET_COLUMNS = 16;
export const SHEET_ROWS = 16;
export const SHEET_SIZE = SHEET_CELL * SHEET_COLUMNS;
export const CELLS_PER_SHEET = SHEET_COLUMNS * SHEET_ROWS;

export interface WebAssetSet {
  /** Folder URL without a trailing slash. */
  base: string;
  things: ArrayBuffer;
  items: string;
  spriteCount: number;
  /** Sheet file names, in sprite order. */
  sheets: readonly string[];
}

export interface LoadProgress {
  loadedBytes: number;
  /** Null while a server does not say how large a file is. */
  totalBytes: number | null;
}

const FILE_NAME = /^[\w-]+\.\w+$/;
const isFileName = (value: unknown): value is string => typeof value === 'string' && FILE_NAME.test(value);

interface WebManifest {
  things: string;
  items: string;
  spriteCount: number;
  sheets: string[];
}

/** Null for another kind of manifest; throws ParseError on a damaged one of this kind. */
export function parseWebManifest(value: unknown): WebManifest | null {
  const json = value as { format?: unknown; things?: unknown; items?: unknown; sheets?: Partial<Record<string, unknown>> } | null;
  if (json?.format !== 'otc-web-1') return null;
  const { things, items, sheets } = json;
  if (!isFileName(things) || !isFileName(items) || !sheets) throw new ParseError('Asset manifest: file names are missing');
  if (sheets.cell !== SHEET_CELL || sheets.columns !== SHEET_COLUMNS || sheets.rows !== SHEET_ROWS) {
    throw new ParseError('Asset manifest: unsupported sheet size');
  }
  const { files, spriteCount } = sheets;
  if (!Array.isArray(files) || !files.every(isFileName) || typeof spriteCount !== 'number'
      || Math.ceil(spriteCount / CELLS_PER_SHEET) !== files.length) {
    throw new ParseError('Asset manifest: the sheet list does not match the sprite count');
  }
  return { things, items, spriteCount, sheets: files };
}

/**
 * Fetch the manifest, things and items files of the set at `base`. Null when
 * the folder holds no set of this format (then the classic files may be there).
 */
export async function loadWebAssetSet(
  base: string,
  onProgress?: (progress: LoadProgress) => void,
): Promise<WebAssetSet | null> {
  const response = await fetch(`${base}/manifest.json`, { cache: 'no-cache' });
  if (!response.ok) return null;
  const manifest = parseWebManifest(await response.json().catch(() => null));
  if (!manifest) return null;

  const names = [manifest.things, manifest.items];
  const responses = await Promise.all(names.map(async (name) => {
    const file = await fetch(`${base}/${name}`);
    if (!file.ok) throw new Error(`Could not load ${name} (HTTP ${file.status}).`);
    return file;
  }));
  const sizes = responses.map(declaredSize);
  const loaded = names.map(() => 0);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const totalBytes = sizes.includes(null) ? null : sum(sizes as number[]);
  const [things, items] = await Promise.all(responses.map((file, i) => readBody(file, (bytes) => {
    loaded[i] = bytes;
    onProgress?.({ loadedBytes: sum(loaded), totalBytes });
  })));
  return {
    base, things: things.buffer, items: new TextDecoder().decode(items),
    spriteCount: manifest.spriteCount, sheets: manifest.sheets,
  };
}

/** Size of the body as it will be read. A compressed transfer only declares its compressed size. */
function declaredSize(response: Response): number | null {
  const length = Number(response.headers.get('content-length'));
  return length > 0 && !response.headers.get('content-encoding') ? length : null;
}

async function readBody(response: Response, onBytes: (total: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) {
    const all = new Uint8Array(await response.arrayBuffer());
    onBytes(all.length);
    return all;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    onBytes(length);
  }
  const all = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  return all;
}

export function progressText({ loadedBytes, totalBytes }: LoadProgress): string {
  const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
  return totalBytes === null
    ? `Loading game assets… ${mb(loadedBytes)} MB`
    : `Loading game assets… ${mb(loadedBytes)} of ${mb(totalBytes)} MB`;
}
