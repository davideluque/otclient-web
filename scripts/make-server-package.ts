// Builds the package for a Linux server (docs/hosting.md): the browser and the
// TV client for Canary, the proxy, and the files of platforms/server.
//   npm run server:package        writes dist-server/otclient-web-<version>.tar.gz and its .sha256
// It builds a copy of the last commit, so nothing private of this folder gets
// in: no game files, no .env.local, no address. A check at the end makes sure.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { publicFileProblems } from './check-public-files.ts';
import { packageVersion } from './build-version.ts';

/** What must never reach the package, one line each. Empty when it is fine. */
export function packageProblems(folder: string): string[] {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  return files.flatMap((entry) => {
    const file = join(entry.parentPath, entry.name);
    const name = relative(folder, file).replaceAll('\\', '/');
    if (!entry.isFile()) return [`${name}: a link or a special file`];
    const problems = publicFileProblems(name, readFileSync(file));
    if (/(^|\/)assets\/\d+\//.test(name)) problems.push('in the folder of the game files');
    return problems.map((problem) => `${name}: ${problem}`);
  });
}

/** The TV's folder gets the browser's own file wherever both have the same, such as the music: the package and the server's disk then hold it once. */
export function shareFiles(web: string, tv: string): void {
  for (const entry of readdirSync(tv, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name), same = join(web, relative(tv, file));
    if (!existsSync(same) || !readFileSync(file).equals(readFileSync(same))) continue;
    rmSync(file);
    linkSync(same, file);
  }
}

function makePackage(root: string): void {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) console.warn('Changes without a commit are not in the package.');
  const version = packageVersion(root);
  if (!version) throw Error('Cannot read the package version from Git.');
  const out = join(root, 'dist-server');
  // Inside this folder, so the build finds node_modules above it and writes no
  // path of this computer into its maps.
  const work = join(out, 'build');
  rmSync(work, { recursive: true, force: true });
  try {
    const source = join(work, 'source');
    const content = join(work, 'otclient-web');
    mkdirSync(source, { recursive: true });
    mkdirSync(content);
    git('archive', '--format=tar', `--output=${join(work, 'source.tar')}`, 'HEAD');
    execFileSync('tar', ['-xf', join(work, 'source.tar'), '-C', source]);

    const env: NodeJS.ProcessEnv = {
      // VITE_* and OT2_* of this terminal would end up in the pages.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VITE_|OT2_|WS2_)/.test(name))),
      NODE_ENV: 'production',
      VITE_CLIENT_VERSION: '860-canary',
      GIT_DIR: resolve(root, git('rev-parse', '--git-dir')), // Both pages carry the package version.
      PROXY_OUT: join(content, 'proxy/server.cjs'),
    };
    for (const script of ['build', 'tv:build', 'build:proxy']) {
      execFileSync('npm', ['run', '--silent', script], { cwd: source, env, stdio: ['ignore', 'inherit', 'inherit'] });
    }
    for (const [from, to] of [['dist', 'web'], ['dist-tv', 'tv']]) {
      cpSync(join(source, from), join(content, to), { recursive: true });
      // The list of 7.6 file names. Game files come from the server's own folder.
      rmSync(join(content, to, 'assets/760'), { recursive: true, force: true });
    }
    // Only for looking into the TV's build at home (npm run tv:inspect).
    for (const name of readdirSync(join(content, 'tv/assets'))) if (name.endsWith('.map')) rmSync(join(content, 'tv/assets', name));
    shareFiles(join(content, 'web'), join(content, 'tv'));
    cpSync(join(source, 'platforms/server'), join(content, 'server'), { recursive: true });
    copyFileSync(join(source, 'scripts/check-asset-dir.ts'), join(content, 'server/check-asset-dir.ts'));
    writeFileSync(join(content, 'VERSION.txt'), `${version}\n`);

    const problems = packageProblems(content);
    if (problems.length) throw Error(`No package made. These files must not be in it:\n${problems.join('\n')}`);

    const name = `otclient-web-${version}.tar.gz`;
    // Without the name of the account that built it, and without macOS's extra files.
    execFileSync('tar', ['--numeric-owner', '-czf', join(out, name), '-C', work, 'otclient-web'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const sum = createHash('sha256').update(readFileSync(join(out, name))).digest('hex');
    writeFileSync(join(out, `${name}.sha256`), `${sum}  ${name}\n`);
    console.log(`\nPackage: ${join(out, name)}\nsha256:  ${sum}\nNext: docs/hosting.md`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) makePackage(resolve(import.meta.dirname, '..'));
