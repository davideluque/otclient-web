import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ESM helper script without type declarations
import { firewallWarning, hostState, isTVHost, launchPlan, needsInstall, onlyHere, parseListeners, updatePlan } from '../../scripts/tv-play.mjs';

describe('tv:play decisions', () => {
  it('knows a host that only this computer can open', () => {
    expect(onlyHere('p1\nf12\nn127.0.0.1:8180')).toBe(true);
    expect(onlyHere('p1\nf12\nn*:8180')).toBe(false);
    expect(onlyHere('p1\nf12\nn127.0.0.1:8180\nf13\nn192.0.2.5:8180')).toBe(false);
    expect(onlyHere('')).toBe(false);
  });
  it('pulls only on a clean main', () => {
    expect(updatePlan('main', '')).toBeNull();
    expect(updatePlan('main', '?? telemetry.jsonl\n?? scripts/probe.ts')).toBeNull();
    expect(updatePlan('main', ' M src/main.ts')).toBe('local changes');
    expect(updatePlan('feature/x', '')).toBe('on feature/x, not main');
  });

  it('reinstalls only when the lockfile is newer than the install', () => {
    expect(needsInstall(10, undefined)).toBe(true);
    expect(needsInstall(10, 5)).toBe(true);
    expect(needsInstall(10, 10)).toBe(false);
    expect(needsInstall(5, 10)).toBe(false);
  });

  it('reads listening processes from lsof field output', () => {
    expect(parseListeners('p60685\nccom.docker.backend\nf5\np12\ncnode\nf20\n')).toEqual([
      { pid: 60685, name: 'com.docker.backend' },
      { pid: 12, name: 'node' },
    ]);
    expect(parseListeners('')).toEqual([]);
  });

  it('recognises the TV host and nothing else', () => {
    expect(isTVHost('/usr/local/bin/node scripts/tv.mjs serve')).toBe(true);
    expect(isTVHost('/usr/local/bin/node scripts/tv.mjs deploy')).toBe(true);
    expect(isTVHost('node --import tsx proxy/server.ts')).toBe(true);
    expect(isTVHost('node node_modules/.bin/vite --port 8180')).toBe(false);
    expect(isTVHost('python3 -m http.server 8090')).toBe(false);
  });

  it('treats the host as running only when both ports belong to it', () => {
    const ports = ['8180', '8090'];
    const root = '/home/p/otclient-web';
    const serve = { pid: 1, commandLine: 'node scripts/tv.mjs serve', cwd: root };
    const proxy = { pid: 2, commandLine: 'node --import tsx proxy/server.ts', cwd: root };
    const other = { pid: 3, name: 'python3', commandLine: 'python3 -m http.server 8180', cwd: '/tmp' };
    expect(hostState(ports, [[], []], root).state).toBe('free');
    expect(hostState(ports, [[serve], [proxy]], root).state).toBe('running');
    const partial = hostState(ports, [[], [proxy]], root);
    expect(partial.state).toBe('conflict');
    expect(partial.message).toContain('nothing serves port 8180');
    const foreign = hostState(ports, [[other], [proxy]], root);
    expect(foreign.state).toBe('conflict');
    expect(foreign.message).toContain('process 3');
  });

  it.each([
    ['a serve host', 'node scripts/tv.mjs serve', 'node --import tsx proxy/server.ts', 'running'],
    ['a deploy host', 'node scripts/tv.mjs deploy', 'node --import tsx proxy/server.ts', 'running'],
    ['swapped roles', 'node --import tsx proxy/server.ts', 'node scripts/tv.mjs serve', 'conflict'],
    ['two previews', 'node scripts/tv.mjs serve', 'node scripts/tv.mjs deploy', 'conflict'],
  ])('classifies %s by port role', (_label, httpCmd, wsCmd, state) => {
    const root = '/home/p/otclient-web';
    const http = { pid: 1, name: 'node', commandLine: httpCmd, cwd: root };
    const ws = { pid: 2, name: 'node', commandLine: wsCmd, cwd: root };
    expect(hostState(['8180', '8090'], [[http], [ws]], root).state).toBe(state);
  });

  it('names an unrelated process by lsof name and PID, never its arguments', () => {
    const root = '/home/p/otclient-web';
    const proxy = { pid: 2, name: 'node', commandLine: 'node --import tsx proxy/server.ts', cwd: root };
    for (const [owners, port] of [
      [[[{ pid: 9, name: 'python3', commandLine: 'python3 -m http.server --token SECRET_MARKER_123', cwd: '/tmp' }], [proxy]], '8180'],
      [[[{ pid: 5, name: 'node', commandLine: 'node scripts/tv.mjs serve', cwd: root }], [{ pid: 9, name: 'python3', commandLine: 'python3 --token SECRET_MARKER_123', cwd: '/tmp' }]], '8090'],
    ]) {
      const result = hostState(['8180', '8090'], owners, root);
      expect(result.state).toBe('conflict');
      expect(result.message).toContain(`Port ${port} is in use by "python3" (process 9)`);
      expect(result.message).not.toContain('SECRET_MARKER_123');
    }
  });

  it('does not reuse a TV host serving another checkout', () => {
    const elsewhere = '/home/p/worktrees/otclient-web-2';
    const result = hostState(['8180', '8090'], [
      [{ pid: 7, name: 'node', commandLine: 'node scripts/tv.mjs serve', cwd: elsewhere }],
      [{ pid: 8, name: 'node', commandLine: 'node --import tsx proxy/server.ts', cwd: elsewhere }],
    ], '/home/p/otclient-web');
    expect(result.state).toBe('conflict');
    expect(result.message).toContain(elsewhere);
  });

  it('warns about the macOS firewall only when it would block the TV', () => {
    const on = 'Firewall is enabled. (State = 1)';
    const off = 'Firewall is disabled. (State = 0)';
    const blockAll = 'Firewall has block all state set to enabled.';
    const open = 'Firewall has block all state set to disabled.';
    const permitted = 'Incoming connection to /x/node is permitted.';
    const blocked = 'Incoming connection to /x/node is blocked.';
    expect(firewallWarning(off, blockAll, blocked)).toBeNull();
    expect(firewallWarning(on, open, permitted)).toBeNull();
    expect(firewallWarning(on, blockAll, permitted)).toContain('Block all incoming connections');
    expect(firewallWarning(on, open, blocked)).toContain('QUICK_START');
    // tv:play allows Node itself when toggling, so only block-all still matters.
    expect(firewallWarning(on, open, blocked, true)).toBeNull();
    expect(firewallWarning(on, blockAll, blocked, true)).toContain('Block all incoming connections');
  });

  it('opens the TV app with the launch options it was given', () => {
    // Always this computer's server, never a configured live one.
    expect(launchPlan([])).toEqual(['--local']);
    expect(launchPlan(['--no-update', '--playtest', '--metrics'])).toEqual(['--local', '--playtest', '--metrics']);
    expect(launchPlan(['--playtest', '--no-launch'])).toBeNull();
    expect(launchPlan(['--browser'])).toBeNull(); // npm run play: never the TV.
  });
});
