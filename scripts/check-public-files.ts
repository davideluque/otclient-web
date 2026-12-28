// This repository and the site built from it are public. Fails when Tibia game
// files (original or converted) or secrets are about to be published.
//   node scripts/check-public-files.ts           tracked files
//   node scripts/check-public-files.ts dist ...  every file in these folders
// With --in-ci it does nothing on a developer's machine, where public/ may hold
// your own Tibia files. The site's host builds with CI set, so a failure there
// also stops the publication.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// Anything else needs a deliberate change here.
const ALLOWED = /\.(ts|mjs|cjs|js|json|jsonc|html|css|md|yml|yaml|sh|example|png|svg|ico|mp3|map|txt|webp|woff2?)$|^(Dockerfile|LICENSE|\.(nvmrc|gitignore|gitattributes|editorconfig|dockerignore))$/;
const GAME_NAMES = /^(tibia\.|catalog-content|appearances|staticdata|sprites-)|^(things|items|sheet|login-scene-[a-z]+)-[0-9a-f]{8,}\.|^login-scene\.json$/i;
const ENV_FILE = /^\.env(\.|$)/;
/** No picture, song or script here comes close; packed game data does. */
const MAX_BYTES = 6 * 1024 * 1024;

const SECRETS: [string, RegExp][] = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40})/],
  ['an API key', /\b(sk-ant-[A-Za-z0-9_-]{20}|sk-proj-[A-Za-z0-9_-]{20}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10}|AIza[0-9A-Za-z_-]{35})/],
  ['a Tailscale key', /\btskey-[a-z]+-[A-Za-z0-9]{8}/],
  ['the site password cookie', /otclient_gate=[0-9a-f]{32}/],
  ['the TV entry key', /(\/enter\/|TV_ENTER_KEY\s*=\s*["']?)[0-9a-f]{32}/],
  ['a password hash', /\$(6|5|2[aby]|apr1)\$[./A-Za-z0-9]{8}/],
  ['a private network name', /\b[a-z0-9-]+\.ts\.net\b/],
];
// 100.64.0.0/10 is how a private VPN numbers its devices. The range itself is fine.
const VPN_ADDRESS = /(?<![\d.])(?!100\.64\.0\.0\/10)100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?![\d.])/;

/** Game data under an innocent name. */
function gameContent(name: string, bytes: Buffer): string | null {
  // A named or an all-zero identifier, then the first node of the tree.
  if (/^(OTBM|OTBI|\0{4}\xfe)/.test(bytes.subarray(0, 5).toString('latin1'))) return 'an OTB file';
  if (name.endsWith('.png') && bytes.length > 24) {
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    // The converter's and the game's own sprite sheets.
    if (width === height && (width === 512 || width === 384) && basename(name) !== 'icon-512.png') {
      if (basename(name) === 'side-wood.png' && createHash('sha256').update(bytes).digest('hex') === 'fa0ac9e2e3e3678d69ed55c8bc82d0497574c166ed0fdde5ded57e6143cc726a') return null;
      return `a ${width}x${height} sprite sheet`;
    }
  }
  if (name.endsWith('.json') && /"format"\s*:\s*"otc-web-/.test(bytes.toString('utf8'))) return 'a converted asset manifest';
  return null;
}

/** Why this file must not be public; empty when it is fine. */
export function publicFileProblems(name: string, bytes: Buffer): string[] {
  const problems: string[] = [];
  const base = basename(name);
  if (ENV_FILE.test(base) && !base.endsWith('.example')) problems.push('an environment file');
  else if (!ALLOWED.test(base)) problems.push('a file type that is not on the allowed list');
  if (GAME_NAMES.test(base)) problems.push('named like a Tibia game file');
  if (bytes.length > MAX_BYTES) problems.push(`larger than ${MAX_BYTES / 1024 / 1024} MB`);
  const content = gameContent(name, bytes);
  if (content) problems.push(content);
  if (!/\.(png|mp3|ico|webp|woff2?)$/.test(base)) {
    const text = bytes.toString('utf8');
    for (const [what, pattern] of SECRETS) if (pattern.test(text)) problems.push(`contains ${what}`);
    if (VPN_ADDRESS.test(text)) problems.push('contains a private VPN address');
  }
  return problems;
}

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes('--in-ci') && !process.env['CI']) process.exit(0);
  const folders = args.filter((arg) => arg !== '--in-ci');
  const files = folders.length
    ? folders.flatMap(filesIn)
    : execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  let bad = 0;
  for (const file of files) {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    // The text itself is not printed: CI logs are public too.
    for (const problem of publicFileProblems(file, readFileSync(file))) {
      console.error(`${file}: ${problem}`);
      bad++;
    }
  }
  if (!files.length) throw Error('No files to check.');
  if (bad) {
    console.error(`\n${bad} problem(s). Tibia files and secrets must never be public.`);
    process.exit(1);
  }
  console.log(`Checked ${files.length} files: no Tibia files or secrets.`);
}
