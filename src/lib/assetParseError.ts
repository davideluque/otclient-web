import { ParseError } from './parseError';

// Associate transient source names with the buffers without retaining the asset
// data. Older IndexedDB bundles have no filename metadata.
const filenames = new WeakMap<ArrayBuffer, string>();

export function identifyAsset(buffer: ArrayBuffer, filename: string): void {
  filenames.set(buffer, filename);
}

export function assetFilename(buffer: ArrayBuffer, fallback: string): string {
  return filenames.get(buffer) ?? fallback;
}

/** Carry parser context through the shared loader to both player-facing pages. */
export class AssetParseError extends Error {
  constructor(filename: string, cause: unknown) {
    super(filename + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
  }
}

export function readAsset<T>(buffer: ArrayBuffer, fallback: string, parse: (buffer: ArrayBuffer) => T): T {
  try {
    return parse(buffer);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    throw new AssetParseError(assetFilename(buffer, fallback), error);
  }
}
