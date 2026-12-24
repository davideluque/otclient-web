/**
 * Shared code must work with every game version and server (#862). It asks the
 * protocol what a server supports, and only createProtocol.ts knows which
 * folder answers. This fails when anything else reaches into one.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

const lib = resolve(import.meta.dirname, '../lib');
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;
/** net/8.6/canary/x.ts → ['8.6', 'canary']; anything outside a version folder → []. */
const home = (file: string): string[] => /^net\/(\d[\d.]*)\/(?:([^/]+)\/)?[^/]+$/.exec(file)?.slice(1).filter(Boolean) ?? [];

function outsiders(): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(lib, { recursive: true, encoding: 'utf8' })) {
    const file = entry.replaceAll('\\', '/');
    if (!file.endsWith('.ts') || file === 'net/createProtocol.ts') continue;
    const [version, server] = home(file);
    for (const [, target] of readFileSync(join(lib, file), 'utf8').matchAll(IMPORT)) {
      const [toVersion, toServer] = home(relative(lib, resolve(lib, dirname(file), target)).replaceAll('\\', '/'));
      const allowed = !toVersion || version !== undefined && (!toServer || toVersion === version && toServer === server);
      if (!allowed) found.push(`${file} → ${target}`);
    }
  }
  return found;
}

it('only createProtocol.ts reaches into a version folder, and only a server into its own folder', () => {
  // 8.60 borrows one packet from the Jamera folder; #862 moves it to where both can use it.
  expect(outsiders()).toEqual(['net/8.6/shopProtocol.ts → ../7.6/jamera/shopProtocol']);
});
