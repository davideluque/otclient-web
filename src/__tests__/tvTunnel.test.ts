import { EventEmitter } from 'node:events';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- plain ESM helper script without type declarations
import { answers, createTunnel, heldHere, sshArgs, sshHost, tunnelPorts } from '../../scripts/tv-tunnel.mjs';

const first = { host: '127.0.0.1', ports: ['7271', '7272'] };
const second = { host: '127.0.0.1', loginPort: '7571', gamePort: '7575' };

describe('the tunnel of tv:play', () => {
  it('carries the ports of every server whose address is this computer', () => {
    expect(tunnelPorts({}, first, second)).toEqual(['7271', '7272', '7571', '7575']);
    expect(tunnelPorts({}, first, null)).toEqual(['7271', '7272']);
    expect(tunnelPorts({}, { ...first, host: 'game.example' }, second)).toEqual(['7571', '7575']);
    expect(tunnelPorts({ OT_COMPOSE_DIR: '../server/docker' }, first, second)).toEqual(['7571', '7575']);
  });

  it('takes the machine as one name, never as an option of ssh', () => {
    expect(sshHost({})).toBeNull();
    expect(sshHost({ TV_SSH_HOST: 'player@game.example' })).toBe('player@game.example');
    expect(() => sshHost({ TV_SSH_HOST: '-oProxyCommand=x' })).toThrow('TV_SSH_HOST');
    expect(() => sshHost({ TV_SSH_HOST: 'game -v' })).toThrow('TV_SSH_HOST');
  });

  it('opens the ports on this computer only, all or none', () => {
    const args = sshArgs('game', ['7571']);
    expect(args).toContain('127.0.0.1:7571:127.0.0.1:7571');
    expect(args).toContain('ExitOnForwardFailure=yes');
    expect(args.at(-1)).toBe('game');
  });
});

describe('keeping it open', () => {
  class Ssh extends EventEmitter { stdout = new EventEmitter(); kill = vi.fn(); }
  let held: Set<string>, started: Ssh[], argsOf: string[][], said: string[];
  const make = () => createTunnel({
    host: 'game', ports: ['7571', '7575'], listening: (port: string) => held.has(port), say: (_: string, text: string) => said.push(text),
    start: (_: string, args: string[]) => { const ssh = new Ssh(); started.push(ssh); argsOf.push(args); return ssh; },
  });
  const up = (ssh: Ssh) => { held.add('7571').add('7575'); ssh.stdout.emit('data', 'tv-tunnel-open\n'); };
  const down = (ssh: Ssh) => { held.clear(); ssh.emit('exit', 255); };
  beforeEach(() => { vi.useFakeTimers(); held = new Set(); started = []; argsOf = []; said = []; });
  afterEach(() => { vi.useRealTimers(); });

  it('uses a tunnel that is open already', async () => {
    held.add('7571').add('7575');
    expect(await make().open()).toBe(true);
    expect(started).toHaveLength(0);
  });

  it('opens only the missing port, and waits as long as the key asks', async () => {
    held.add('7571');
    const opening = make().open();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(argsOf[0]).not.toContain('127.0.0.1:7571:127.0.0.1:7571');
    up(started[0]!);
    expect(await opening).toBe(true);
  });

  it('says when ssh gave up', async () => {
    const opening = make().open();
    down(started[0]!);
    expect(await opening).toBe(false);
  });

  it('opens it again after it broke, with longer pauses while that fails', async () => {
    const tunnel = make();
    const opening = tunnel.open(); up(started[0]!); await opening;
    void tunnel.keep();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(started).toHaveLength(1);
    down(started[0]!);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(started).toHaveLength(2);
    down(started[1]!);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(started).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(started).toHaveLength(3);
    up(started[2]!);
    await vi.advanceTimersByTimeAsync(0);
    expect(said.at(-1)).toContain('open again');
    tunnel.close();
    expect(started[2]!.kill).toHaveBeenCalled();
  });

  it('also replaces a tunnel of somebody else that breaks while its own one lives', async () => {
    held.add('7571');
    const tunnel = make();
    const opening = tunnel.open(); up(started[0]!); await opening;
    void tunnel.keep();
    held.delete('7571');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(argsOf[1]).toContain('127.0.0.1:7571:127.0.0.1:7571');
    expect(argsOf[1]).not.toContain('127.0.0.1:7575:127.0.0.1:7575');
    up(started[1]!);
    tunnel.close();
    for (const ssh of started) expect(ssh.kill).toHaveBeenCalled();
  });

  it('counts only a program that listens on 127.0.0.1 or everywhere', () => {
    expect(heldHere('p12\nf4\nn127.0.0.1:7571')).toBe(true);
    expect(heldHere('p12\nf4\nn*:7571')).toBe(true);
    expect(heldHere('p12\nf4\nn192.0.2.5:7571\nf5\nn[::1]:7571')).toBe(false);
    expect(heldHere('')).toBe(false);
  });

  it('opens nothing after it was closed', async () => {
    const tunnel = make();
    void tunnel.keep();
    tunnel.close();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(started).toHaveLength(0);
  });
});

describe('whether a server is really there', () => {
  let server: Server | null = null;
  const listen = (onSocket: (socket: import('node:net').Socket) => void) => new Promise<number>((done) => {
    server = createServer(onSocket).listen(0, '127.0.0.1', () => done((server!.address() as AddressInfo).port));
  });
  afterEach(() => { server?.close(); server = null; });

  it('believes a port that stays open', async () => {
    expect(await answers('127.0.0.1', await listen((socket) => { socket.on('error', () => {}); }), 100)).toBe(true);
  });

  it('does not believe a tunnel that hangs up, because nothing listens at its other end', async () => {
    expect(await answers('127.0.0.1', await listen((socket) => { socket.end(); }), 500)).toBe(false);
  });

  it('knows a closed port', async () => {
    const port = await listen(() => {});
    await new Promise((done) => { server!.close(done); });
    expect(await answers('127.0.0.1', port, 100)).toBe(false);
  });
});
