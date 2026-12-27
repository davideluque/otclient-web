// Packs sprites, things and item roles into the file set of docs/assets-860.md.

import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

const deflateAsync = promisify(deflate);

const CELL = 32;
const COLUMNS = 16;
const ROWS = 16;
export const CELLS_PER_SHEET = COLUMNS * ROWS;
const CELL_ROW_BYTES = CELL * 4;
const SHEET_ROW_BYTES = COLUMNS * CELL_ROW_BYTES;

export interface WebAssetManifest {
  format: 'otc-web-1';
  things: string;
  items: string;
  sheets: { cell: number; columns: number; rows: number; count: number; spriteCount: number; files: string[] };
}

export interface WebAssetInput {
  things: Uint8Array;
  /** Contents of the items file (ItemKnowledgeJson). */
  items: unknown;
  spriteCount: number;
  /** 32x32 RGBA of sprite `id` (from 1). Only used until the next call. */
  readCell: (id: number) => Uint8Array;
  emit: (name: string, bytes: Uint8Array) => Promise<void> | void;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  chunk.set(data, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

/** RGBA PNG without row filters, which suits flat pixel art best. `rows` holds a 0 byte before each row. */
export async function encodePng(width: number, height: number, rows: Uint8Array): Promise<Buffer> {
  return png(width, height, 6, rows);
}

/** One byte for each pixel: its place in `palette` (RGB). The place `clear` is see-through. */
export async function encodePalettePng(width: number, height: number, pixels: Uint8Array, palette: Uint8Array, clear: number): Promise<Buffer> {
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  return png(width, height, 3, rows, pngChunk('PLTE', palette), pngChunk('tRNS', new Uint8Array(clear + 1).fill(255, 0, clear)));
}

async function png(width: number, height: number, colourType: number, rows: Uint8Array, ...before: Buffer[]): Promise<Buffer> {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, colourType, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    ...before,
    pngChunk('IDAT', await deflateAsync(rows, { level: 9 })),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

export const contentHash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** Sheets compressed at the same time; zlib runs them on Node's worker threads. */
const PARALLEL = 3;

export async function packWebAssets(input: WebAssetInput): Promise<WebAssetManifest> {
  const count = Math.ceil(input.spriteCount / CELLS_PER_SHEET);
  const files = new Array<string>(count);

  const writeSheet = async (sheet: number) => {
    const rows = new Uint8Array(ROWS * CELL * (1 + SHEET_ROW_BYTES));
    const first = sheet * CELLS_PER_SHEET;
    for (let cell = 0; cell < CELLS_PER_SHEET && first + cell < input.spriteCount; cell++) {
      const pixels = input.readCell(first + cell + 1);
      const left = 1 + (cell % COLUMNS) * CELL_ROW_BYTES;
      const top = Math.floor(cell / COLUMNS) * CELL;
      for (let y = 0; y < CELL; y++) {
        rows.set(pixels.subarray(y * CELL_ROW_BYTES, (y + 1) * CELL_ROW_BYTES), (top + y) * (1 + SHEET_ROW_BYTES) + left);
      }
    }
    const png = await encodePng(COLUMNS * CELL, ROWS * CELL, rows);
    files[sheet] = `sheet-${contentHash(png)}.png`;
    await input.emit(files[sheet], png);
  };
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < count) await writeSheet(next++);
  }));

  const things = `things-${contentHash(input.things)}.dat`;
  await input.emit(things, input.things);
  const itemBytes = new TextEncoder().encode(JSON.stringify(input.items));
  const items = `items-${contentHash(itemBytes)}.json`;
  await input.emit(items, itemBytes);

  const manifest: WebAssetManifest = {
    format: 'otc-web-1', things, items,
    sheets: { cell: CELL, columns: COLUMNS, rows: ROWS, count, spriteCount: input.spriteCount, files },
  };
  // Last, so an interrupted run never leaves a manifest that names missing files.
  await input.emit('manifest.json', new TextEncoder().encode(JSON.stringify(manifest) + '\n'));
  return manifest;
}
