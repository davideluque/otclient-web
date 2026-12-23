import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { checkOutput, OutputRefused, writePrivateFile } from '../../scripts/lib/assetOutput';

const run = promisify(execFile);
let root: string;
let server: string;
let repo: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'asset-commands-'));
  server = join(root, 'server');
  repo = join(root, 'repo');
  await mkdir(join(server, 'items'), { recursive: true });
  await mkdir(join(repo, '.git'), { recursive: true });
});
afterAll(() => rm(root, { recursive: true, force: true }));

it('refuses a file or folder in a git work tree or in its source, links included', async () => {
  await symlink(repo, join(root, 'link'));
  for (const path of [join(repo, 'roles.json'), join(root, 'link/roles.json'), join(server, 'roles.json'), join(server, 'new/set')]) {
    await expect(checkOutput(path, [server])).rejects.toThrow(OutputRefused);
  }
  await expect(checkOutput(join(root, 'roles.json'), [server])).resolves.toBeUndefined();
});

it('writes private files, also over one others could read', async () => {
  const path = join(root, 'roles-mode.json');
  await writeFile(path, 'old', { mode: 0o644 });
  await writePrivateFile(path, 'new');
  expect((await stat(path)).mode & 0o777).toBe(0o600);
});

it.each([
  ['extract-asset-roles.ts', 'roles.json'],
  ['make-placeholder-assets.ts', 'set'],
])('%s writes nothing into the server data or a repository', async (script, name) => {
  for (const dir of [server, repo]) {
    const before = await readdir(dir);
    const done = run(process.execPath, ['--import', 'tsx', resolve('scripts', script), server, join(dir, name)]);
    await expect(done).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/is inside/) as unknown });
    expect(await readdir(dir)).toEqual(before);
  }
}, 60_000);
