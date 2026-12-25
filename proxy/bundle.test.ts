import { once } from 'node:events';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The Docker image and the server package both run this bundle, so it must start
// under plain Node (no tsx, no node_modules).
it('build:proxy output starts, listens and stops on SIGTERM', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxy-bundle-'));
  const out = join(dir, 'server.cjs');
  let child: ChildProcess | undefined;
  try {
    execFileSync('npm', ['run', '--silent', 'build:proxy'], { env: { ...process.env, PROXY_OUT: out } });
    const proxy = spawn(process.execPath, [out], { cwd: dir, env: { ...process.env, WS_PORT: '18093', WS_HOST: '127.0.0.1' } });
    child = proxy;
    const line = await new Promise<string>((resolve, reject) => {
      let buf = '';
      proxy.stdout.on('data', (d: Buffer) => { buf += d; if (buf.includes('listening')) resolve(buf); });
      proxy.on('exit', (c) => reject(new Error(`exited ${c}`)));
    });
    expect((await fetch('http://127.0.0.1:18093/healthz')).status).toBe(200);
    proxy.removeAllListeners('exit');
    proxy.kill('SIGTERM');
    expect(await once(proxy, 'exit')).toEqual([0, null]);
    expect(line).toContain('WebSocket proxy listening on ws://127.0.0.1:18093');

    const refused = spawnSync(process.execPath, [out], { cwd: dir, encoding: 'utf8', env: { PATH: process.env['PATH'], NODE_ENV: 'production' } });
    expect(refused.status).toBe(78);
    expect(refused.stderr).toContain('WS_ALLOWED_ORIGINS is required');
  } finally {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
