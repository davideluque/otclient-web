import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The Docker image and deploy-host.sh both run this bundle, so it must start
// under plain Node (no tsx, no node_modules).
it('build:proxy output starts and listens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxy-bundle-'));
  const out = join(dir, 'server.cjs');
  try {
    execFileSync('npm', ['run', '--silent', 'build:proxy'], { env: { ...process.env, PROXY_OUT: out } });
    const child = spawn(process.execPath, [out], { cwd: dir, env: { ...process.env, WS_PORT: '18093', WS_HOST: '127.0.0.1' } });
    const line = await new Promise<string>((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (d: Buffer) => { buf += d; if (buf.includes('listening')) resolve(buf); });
      child.on('exit', (c) => reject(new Error(`exited ${c}`)));
    }).finally(() => child.kill());
    expect(line).toContain('WebSocket proxy listening on ws://127.0.0.1:18093');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);
