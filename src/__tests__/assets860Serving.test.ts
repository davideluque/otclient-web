// @vitest-environment node
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS build plugin without type declarations
import { assets860Middleware, assets860Serving } from '../../scripts/assets-860-serving.mjs';

let root: string;
let server: Server;
let origin: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'assets-860-'));
  await mkdir(join(root, 'set/sub'), { recursive: true });
  await writeFile(join(root, 'secret.txt'), 'secret');
  await writeFile(join(root, 'set/.hidden'), 'secret');
  await writeFile(join(root, 'set/manifest.json'), '{}');
  await writeFile(join(root, 'set/sheet-0123456789abcdef.png'), 'png');
  const middleware = assets860Middleware(join(root, 'set'), '/play/') as
    (req: unknown, res: unknown, next: () => void) => void;
  server = createServer((req, res) => middleware(req, res, () => res.end('next')));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

describe('/assets/860/ in dev and preview', () => {
  it('serves the manifest uncached and hashed files for good', async () => {
    const manifest = await fetch(`${origin}/play/assets/860/manifest.json?x=1`);
    expect([await manifest.text(), manifest.headers.get('cache-control')]).toEqual(['{}', 'no-store']);
    const sheet = await fetch(`${origin}/play/assets/860/sheet-0123456789abcdef.png`);
    expect(sheet.headers.get('content-type')).toBe('image/png');
    expect(sheet.headers.get('cache-control')).toContain('immutable');
  });

  it('has other files revalidated', async () => {
    for (const name of ['sheet-1.png', 'notes.txt']) await writeFile(join(root, 'set', name), 'old');
    for (const name of ['sheet-1.png', 'notes.txt']) {
      const url = `${origin}/play/assets/860/${name}`;
      const first = await fetch(url);
      expect(first.headers.get('cache-control')).toBe('private, no-cache');
      const headers = { 'If-None-Match': first.headers.get('etag')! };
      expect((await fetch(url, { headers })).status).toBe(304);
      await writeFile(join(root, 'set', name), 'newer');
      expect(await (await fetch(url, { headers })).text()).toBe('newer');
    }
  });

  it.each(['missing.png', '..%2fsecret.txt', '.hidden', 'sub', 'sub/x.png', ''])(
    'answers 404 for %j', async (name) => {
      expect((await fetch(`${origin}/play/assets/860/${name}`)).status).toBe(404);
    });

  it('leaves other paths alone', async () => {
    expect(await (await fetch(`${origin}/play/assets/760/manifest.json`)).text()).toBe('next');
  });
});

it('keeps a set in public/ out of builds', async () => {
  const project = join(root, 'project');
  await mkdir(join(project, 'public/assets/860'), { recursive: true });
  await mkdir(join(project, 'public/assets/760'), { recursive: true });
  await writeFile(join(project, 'public/assets/860/manifest.json'), '{}');
  await writeFile(join(project, 'public/assets/760/manifest.json'), '{}');
  await writeFile(join(project, 'index.html'), '<p>hi</p>');
  await symlink(join(process.cwd(), 'node_modules'), join(project, 'node_modules'));
  await build({ root: project, configFile: false, logLevel: 'silent', plugins: [assets860Serving()] });
  expect(existsSync(join(project, 'dist/assets/760/manifest.json'))).toBe(true);
  expect(existsSync(join(project, 'dist/assets/860'))).toBe(false);
});
