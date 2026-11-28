/** Carry parser context through the shared loader to both player-facing pages. */
export class AssetParseError extends Error {
  constructor(filename: string, cause: unknown) {
    super(filename + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
  }
}

export function readAsset<T>(filename: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw new AssetParseError(filename, error);
  }
}
