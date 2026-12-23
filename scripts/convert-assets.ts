// npm run assets:convert -- <official dir> <server data dir> <out dir> [--force]
//
// Converts the official client's files once into the set the 8.60 client
// loads (docs/assets-860.md). Local files only; the output is private.
import { convertAssets } from './lib/convertAssets';
import { isDirectory, OutputRefused } from './lib/assetOutput';

const args = process.argv.slice(2);
const [officialDir, serverDir, outDir, ...rest] = args.filter((arg) => arg !== '--force');
if (!outDir || rest.length > 0 || !await isDirectory(officialDir) || !await isDirectory(serverDir)) {
  console.error('Usage: npm run assets:convert -- <official dir> <server data dir> <out dir> [--force]');
  process.exit(2);
}
const started = performance.now();
try {
  const result = await convertAssets({ officialDir, serverDir, outDir, force: args.includes('--force'), log: console.log });
  console.log(`\n${result.report.lines.join('\n')}`);
  if (result.unresolvedRoles.length > 0) {
    console.log(`item actions only known while the server runs:\n  ${result.unresolvedRoles.join('\n  ')}`);
  }
  console.log(`\n${result.spriteCount} sprites on ${result.sheets} sheets, the first ${result.mapSheets} cover the server's map; `
    + `${(result.bytes / 1e6).toFixed(0)} MB in ${((performance.now() - started) / 1000).toFixed(0)} s, `
    + `peak memory ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`);
  console.log(result.report.verdict);
  process.exitCode = { MATCH: 0, 'DOES NOT MATCH': 1, INCONCLUSIVE: 2 }[result.report.verdict];
} catch (error) {
  if (!(error instanceof OutputRefused)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
