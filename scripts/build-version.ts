import { spawnSync } from 'node:child_process';

/** The package and both pages use the committer's calendar day, even across time zones. */
export function packageVersion(cwd: string): string {
  const git = spawnSync('git', ['--git-dir=' + (process.env.GIT_DIR || '.git'), 'show', '-s', '--no-notes',
    '--format=%cd-%h', '--date=format:%Y%m%d', '--abbrev=12', 'HEAD'], { cwd, encoding: 'utf8' });
  const version = git.stdout?.trim();
  return git.status === 0 && /^\d{8}-[a-f0-9]{12,}$/.test(version) ? version : '';
}

export function buildStamp(command: string, root: string): string {
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return JSON.stringify(command === 'build' ? packageVersion(root) || today : '');
}
