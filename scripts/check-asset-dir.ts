// Refuses an asset directory that would break the live game: an unreadable
// manifest, a missing or empty file, or an 8.60 file name without a content
// hash (nginx lets browsers keep those files for a year).
// Says "Good", or what a usable set still lacks.
//   node scripts/check-asset-dir.ts <directory> <860|760>
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HASHED = /-[0-9a-f]{8,}\.[a-z0-9]+$/;

/** Problems found, empty when the directory can be published. */
export function assetProblems(dir: string, set: string): string[] {
  let manifest: {
    format?: unknown; things?: unknown; items?: unknown;
    sheets?: { files?: unknown }; files?: { dat?: unknown; spr?: unknown; otb?: unknown };
  } | null;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return ['manifest.json is missing or not valid JSON'];
  }
  let names: unknown[];
  if (manifest?.format === 'otc-web-1') {
    const sheets = manifest.sheets?.files;
    if (!Array.isArray(sheets) || !sheets.length) return ['manifest.json lists no sprite sheets'];
    names = [manifest.things, manifest.items, ...sheets];
  } else if (set === '860') {
    return ['manifest.json is not in the converted format otc-web-1'];
  } else {
    names = [manifest?.files?.dat, manifest?.files?.spr, manifest?.files?.otb];
  }
  const problems: string[] = [];
  for (const name of names) {
    if (typeof name !== 'string' || !/^[\w.-]+$/.test(name)) {
      problems.push(`manifest.json has an invalid file name: ${JSON.stringify(name)}`);
      continue;
    }
    if (set === '860' && !HASHED.test(name)) problems.push(`${name} has no content hash in its name`);
    if (!statSync(join(dir, name), { throwIfNoEntry: false })?.size) problems.push(`${name} is missing or empty`);
  }
  return problems;
}

/** What is wrong inside a set whose files are all there. */
export function assetGaps(dir: string): string[] {
  const read = (name: string): Record<string, unknown> => {
    try {
      return JSON.parse(readFileSync(join(dir, name), 'utf8')) ?? {};
    } catch {
      return {};
    }
  };
  const { format, items } = read('manifest.json');
  if (format !== 'otc-web-1') return [];
  const roles = read(String(items)), known = (field: string) => Array.isArray(roles[field]) && roles[field].length > 0;
  if (roles.format !== 'otc-web-items-1' || !roles.names) return [`${String(items)} is no items file, so the game cannot start`];
  const gaps: string[] = [];
  const unknown = [!known('ropeSpots') && 'rope spots', !known('ropes') && 'ropes'].filter(Boolean);
  if (unknown.length) gaps.push(`${String(items)} knows no ${unknown.join(' and no ')}, so nobody climbs with a rope. A newer items file is needed`);
  const { floors } = read('whole-map.json');
  if (!Array.isArray(floors) || !floors.length) gaps.push('whole-map.json is missing or empty, so players see the map only where they have been. Make it with assets:whole-map');
  else for (const floor of floors as ({ file?: unknown } | null)[]) {
    const name = String(floor?.file);
    if (!/^[\w.-]+$/.test(name) || !statSync(join(dir, name), { throwIfNoEntry: false })?.size) gaps.push(`${name}, a floor of the whole map, is missing or empty`);
  }
  return gaps;
}

// On a server it is started through the link "current".
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [dir, set] = process.argv.slice(2);
  const problems = assetProblems(dir, set);
  if (problems.length) {
    console.error(`${dir} cannot be published:`);
    for (const problem of problems.slice(0, 10)) console.error(`- ${problem}`);
    if (problems.length > 10) console.error(`- and ${problems.length - 10} more`);
    process.exit(1);
  }
  const gaps = assetGaps(dir);
  console.log(gaps.length ? `Not complete: ${dir}\n- ${gaps.join('\n- ')}` : `Good. ${dir} is complete.`);
}
