import { SHEET_SIZE } from './manifest';
import type { LoadedSheet, SheetImage } from './sheetStore';

/** A request that hangs would keep its connection from the others. */
const TIMEOUT_MS = 20_000;

export async function loadSheet(url: string): Promise<LoadedSheet> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const image = await decode(blob);
    if (image.width !== SHEET_SIZE || image.height !== SHEET_SIZE) throw new Error(`${image.width}x${image.height} sheet`);
    return { image, bytes: blob.size };
  } finally {
    clearTimeout(timer);
  }
}

/** Chromium (79 on webOS 6 too) decodes a blob into a bitmap off the main thread. */
async function decode(blob: Blob): Promise<SheetImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
    } catch { /* No bitmaps from blobs, or not with these options: an <img> reads any PNG. */ }
  }
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
}
