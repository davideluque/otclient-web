import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- plain ESM helper script without type declarations
import { closedBeforeLaunch } from '../../scripts/tv-app.mjs';

describe('closedBeforeLaunch', () => {
  it('waits for the TV to stop the app, also when closing reports an error', async () => {
    const running = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await closedBeforeLaunch(() => Promise.reject(Error('not running')), running, { waitMs: 0 })).toBe(true);
    expect(running).toHaveBeenCalledTimes(2);
  });
  it('reports an app that stays open', async () => {
    expect(await closedBeforeLaunch(() => Promise.resolve(), () => Promise.resolve(true), { checks: 2, waitMs: 0 })).toBe(false);
  });
});

// The real script against a stand-in for LG's ares-launch.
describe('tv:launch', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'tv-launch-'));
    writeFileSync(path.join(dir, 'ares-launch'), `#!/bin/sh
echo "$@" >> "${dir}/calls"
case "$*" in
  *--running*) [ -f "${dir}/broken" ] && exit 1; [ -f "${dir}/open" ] && echo org.otclient.tv ;;
  *--close*) [ -f "${dir}/stuck" ] || rm -f "${dir}/open" ;;
esac
exit 0
`);
    chmodSync(path.join(dir, 'ares-launch'), 0o755);
    writeFileSync(path.join(dir, 'open'), '');
  });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function launch(...flags: string[]) {
    return new Promise<{ failed: boolean; steps: string[] }>((done) => {
      execFile(process.execPath, ['scripts/tv.mjs', 'launch', ...flags], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOST_IP: '192.0.2.4', TV_ORIGIN: 'https://game.example' },
      }, (error) => {
        const steps = readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n')
          .map((line) => (/--close|--running/.exec(line)?.[0] ?? 'launch'));
        done({ failed: error !== null, steps });
      });
    });
  }

  it('closes an open game before switching the server', async () => {
    expect(await launch('--live')).toEqual({ failed: false, steps: ['--close', '--running', 'launch'] });
  });
  it('does not launch when it cannot confirm that the game closed', async () => {
    writeFileSync(path.join(dir, 'broken'), '');
    expect(await launch('--local')).toEqual({ failed: true, steps: ['--close', '--running'] });
  });
  it('leaves an open game running for a launch without a server choice', async () => {
    expect(await launch('--metrics')).toEqual({ failed: false, steps: ['launch'] });
  });
});
