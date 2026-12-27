// npm run assets:fetch-items [-- <machine>]
//
// Brings a new items file from the machine of the game server into the 8.60 set
// of this computer (docs/assets-860.md), over the same ssh as `npm run tv:play`.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { loadEnv } from 'vite';
import { parseItemKnowledge } from '../src/lib/jamera/itemKnowledge';
import { checkOutput, writePrivateFile } from './lib/assetOutput';
import { contentHash, type WebAssetManifest } from './lib/webAssets';
// @ts-expect-error -- plain ESM helper script without type declarations
import { sshHost } from './tv-tunnel.mjs';

/** Where the file waits on the other machine. Not in a home folder: the one who logs in may be somebody else there. */
const WAITING = '/var/tmp/otclient-items/items.json';

/** For the player to read: what is wrong and what to do. */
export class NotFetched extends Error {}

/** The file in what ssh brought: a login there may print a greeting first. */
export const withoutGreeting = (output: Buffer): Buffer => output.subarray(Math.max(0, output.indexOf('{"format":"otc-web-items-1"')));

/** Puts the items file into the set. Returns whether anything changed. The old file stays beside it. */
export async function putItems(dir: string, content: Uint8Array): Promise<boolean> {
  const manifestPath = join(dir, 'manifest.json');
  const manifest = await readFile(manifestPath, 'utf8').then((text) => JSON.parse(text) as Partial<WebAssetManifest>).catch(() => null);
  if (manifest?.format !== 'otc-web-1' || typeof manifest.items !== 'string') throw new NotFetched(`${dir} holds no 8.60 set. Is OTCLIENT_ASSETS_860 in .env.local right?`);
  try {
    parseItemKnowledge(Buffer.from(content).toString('utf8'));
  } catch {
    throw new NotFetched('What came from the other machine is no items file.');
  }
  const name = `items-${contentHash(content)}.json`, path = join(dir, name);
  if (manifest.items === name && await readFile(path).then((old) => old.equals(content), () => false)) return false;
  await checkOutput(dir, []); // Never into a folder that git watches.
  await writePrivateFile(path, content);
  // Last, so the set never names a file that is not there.
  await writePrivateFile(manifestPath, JSON.stringify({ ...manifest, items: name }) + '\n');
  return true;
}

async function main(): Promise<void> {
  const root = resolve(import.meta.dirname, '..'), env = loadEnv('tv', root, ['OTCLIENT_', 'TV_']);
  // The TV and a browser may each have a file of settings. All must mean the same folder, or the game would go on with the old file.
  const dirs = [...new Set(['tv', 'development', 'production'].map((mode) => loadEnv(mode, root, 'OTCLIENT_').OTCLIENT_ASSETS_860))].filter(Boolean);
  if (!dirs.length) throw new NotFetched('OTCLIENT_ASSETS_860 is not set in .env.local, so I do not know where the graphics are.');
  if (dirs.length > 1) throw new NotFetched('OTCLIENT_ASSETS_860 names different folders in your .env files. Keep only the line in .env.local.');
  const host = sshHost({ TV_SSH_HOST: process.argv[2] ?? env.TV_SSH_HOST }) as string | null;
  if (!host) throw new NotFetched('TV_SSH_HOST is not set in .env.tv.local, so I do not know the other machine. Name it here instead, as you do for ssh: npm run assets:fetch-items -- user@machine');
  console.log('Fetching the items file. Your key may ask for Touch ID.');
  // An entry in ~/.ssh/config may start a command or a tunnel of its own; neither belongs here.
  const options = ['ConnectTimeout=15', 'RemoteCommand=none', 'ClearAllForwardings=yes'].flatMap((option) => ['-o', option]);
  const { stdout } = await promisify(execFile)('ssh', ['-T', '-a', ...options, host, `cat ${WAITING}`], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 })
    .catch((error: Error & { stderr?: Buffer }) => { throw new NotFetched(`The items file could not be fetched: ${(String(error.stderr ?? '').trim() || error.message).replace(/\s+/g, ' ')}`); });
  const changed = await putItems(resolve(root, dirs[0]), withoutGreeting(stdout));
  console.log(changed ? '✓ It worked: the new items file is in place. Load the game again to use it.' : '✓ The new items file was in place already. Nothing was changed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error: unknown) => {
    console.error(`✗ It did not work, and the game goes on with the old items file. ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
