// npm run perf:build -- <out dir>: the TV build for npm run perf:scenes. It logs
// in to the scene server's throwaway key and exposes the world to the script,
// so it is for measuring only and never published.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { mockRsaKey, writeRsaKey } from './mock-rsa-key.mjs';
import { PERF_KEY } from './perf-key.mjs';

const out = process.argv[2];
if (!out) { console.error('Usage: npm run perf:build -- <out dir>'); process.exit(2); }
if (!existsSync(PERF_KEY)) { mkdirSync(dirname(PERF_KEY), { recursive: true }); writeRsaKey(PERF_KEY); }
process.env.MOCK_RSA_KEY_FILE = PERF_KEY;
execFileSync('npx', ['vite', 'build', '--config', 'vite.tv.config.ts', '--mode', 'tv', '--outDir', resolve(out), '--emptyOutDir'], {
  stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, VITE_PERF_HOOKS: '1', VITE_CLIENT_VERSION: '860', VITE_RSA_MODULUS: mockRsaKey().modulus },
});
console.log('Built ' + resolve(out));
