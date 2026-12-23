import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { playtestEndpoint } from '../lib/playtest/recorder';
import { resolveProxyOverride } from '../lib/jamera/proxyUrl';

// @ts-expect-error -- plain ESM helper script without type declarations
import { launchServer, packagedServers } from '../../scripts/tv-servers.mjs';

type Launch = Record<string, unknown>;
type Result = { url: URL; protectedSite: boolean; store: Record<string, string> };
type PadSample = { buttons: boolean[]; axes: number[] };
// The webOS shell is a plain ES5 script; load it as the TV does, as a global function.
const source = readFileSync(new URL('../../platforms/webos/shell/destination.js', import.meta.url), 'utf8');
const context: {
  URL: typeof URL;
  tvDestination?: (p?: Launch, d?: Launch, s?: Launch) => Result;
  tvPreselect?: (p: Launch | undefined, d: Launch, remembered: string) => string | null;
  tvChoose?: (server: string, p: Launch | undefined, d: Launch) => Launch;
  tvMenuInput?: (before: PadSample, now: PadSample) => string;
} = { URL };
runInNewContext(source, context);
const destination = context.tvDestination!;
const proxyOf = (result: Result) => result.url.searchParams.get('proxy');

describe('TV launcher destination', () => {
  it('keeps the host-computer flow: http origin, ws proxy on the given or stored port', () => {
    const launched = destination({ origin: 'http://192.168.1.5:8180', proxyPort: '18090', playtest: true });
    expect(launched.url.href).toBe('http://192.168.1.5:8180/jamera.html?tv=1&proxy=ws%3A%2F%2F192.168.1.5%3A18090&playtest=1');
    expect(launched.store).toEqual({ origin: 'http://192.168.1.5:8180', proxyPort: '18090', proxyPath: '' });
    expect(proxyOf(destination({}, {}, { origin: 'http://192.168.1.5:8180', proxyPort: '18090' }))).toBe('ws://192.168.1.5:18090');
    expect(proxyOf(destination({ origin: 'http://10.0.0.2:8180' }))).toBe('ws://10.0.0.2:8090');
  });

  it('uses wss on the same host under /ws for an https origin', () => {
    const launched = destination({ origin: 'https://game.example' });
    expect(launched.url.origin).toBe('https://game.example');
    expect(proxyOf(launched)).toBe('wss://game.example/ws');
    expect(launched.store).toEqual({ origin: 'https://game.example', proxyPort: '', proxyPath: '/ws' });
  });

  it('honours an explicit proxy port or path for https', () => {
    expect(proxyOf(destination({ origin: 'https://game.example', proxyPort: '8443' }))).toBe('wss://game.example:8443');
    expect(proxyOf(destination({ origin: 'https://game.example:8443', proxyPath: '/bridge/' }))).toBe('wss://game.example:8443/bridge');
  });

  it('does not reuse a stored host-computer port for an https origin', () => {
    expect(proxyOf(destination({ origin: 'https://game.example' }, {}, { origin: 'http://10.0.0.2:8180', proxyPort: '8090' })))
      .toBe('wss://game.example/ws');
  });

  it('does not reuse a stored port for another http server', () => {
    const stored = { origin: 'http://10.0.0.2:8180', proxyPort: '18090' };
    expect(proxyOf(destination({}, { origin: 'http://game.example' }, stored))).toBe('ws://game.example:8090');
    expect(proxyOf(destination({ origin: 'http://10.0.0.2:8180' }, {}, stored))).toBe('ws://10.0.0.2:18090');
  });

  it('prefers launch params, then the packaged origin, then the stored one', () => {
    const packaged = { origin: 'https://game.example' };
    const stored = { origin: 'http://10.0.0.2:8180', proxyPort: '8090' };
    expect(destination({}, packaged, stored).url.origin).toBe('https://game.example');
    expect(destination({ origin: 'http://10.0.0.3:8180' }, packaged, stored).url.origin).toBe('http://10.0.0.3:8180');
  });

  it('rejects other schemes, credentials and odd proxy paths', () => {
    expect(() => destination({ origin: 'file:///etc' })).toThrow();
    expect(() => destination({ origin: 'https://user:pw@game.example' })).toThrow();
    expect(() => destination({ origin: 'https://game.example', proxyPath: '//evil.example' })).toThrow();
    expect(() => destination({ origin: 'https://game.example', proxyPath: 'ws' })).toThrow();
    expect(() => destination({})).toThrow();
  });

  it('gives the game page a proxy it accepts, and sinks on the host root', () => {
    const proxy = proxyOf(destination({ origin: 'https://game.example' }))!;
    expect(resolveProxyOverride(proxy, { hostname: 'game.example' })).toBe('wss://game.example/ws');
    expect(playtestEndpoint(proxy)).toBe('https://game.example/playtest');
  });
});

const KEY = 'enter-key_0123456789';
const packaged = {
  origin: 'https://game.example', enterKey: KEY, local: { origin: 'http://192.0.2.5:8180', proxyPort: '18090' },
};

describe('TV launcher server choice', () => {
  const choose = (server: string, params?: Launch) => destination(context.tvChoose!(server, params, packaged), packaged, {});

  it('asks only when the package names two servers and the launch names none', () => {
    const ask = context.tvPreselect!;
    expect(ask({}, packaged, '')).toBe('live');
    expect(ask(undefined, packaged, 'local')).toBe('local');
    expect(ask({}, packaged, 'anything')).toBe('live');
    expect(ask({ origin: 'http://192.0.2.5:8180' }, packaged, 'live')).toBeNull();
    expect(ask({}, { origin: 'https://game.example' }, 'local')).toBeNull();
    expect(ask({}, {}, 'local')).toBeNull();
  });

  it('keeps launch options for either server', () => {
    expect(choose('live', { metrics: true }).url.searchParams.get('metrics')).toBe('1');
    const local = choose('local', { playtest: true });
    expect(local.url.href).toBe('http://192.0.2.5:8180/jamera.html?tv=1&proxy=ws%3A%2F%2F192.0.2.5%3A18090&playtest=1');
  });

  it('opens the protected live site through its enter key, with the same query', () => {
    const live = choose('live');
    expect(live.protectedSite).toBe(true);
    expect(live.url.pathname).toBe('/enter/' + KEY);
    expect(live.url.search).toBe('?tv=1&proxy=wss%3A%2F%2Fgame.example%2Fws');
    expect(JSON.stringify(live.store)).not.toContain(KEY);
    // A launch from the computer names the origin, never the key: the package supplies it.
    expect(destination({ origin: 'https://game.example' }, packaged).url.pathname).toBe('/enter/' + KEY);
  });

  it('never sends the key to another origin', () => {
    for (const result of [choose('local'), destination({ origin: 'https://other.example' }, packaged),
      destination({ origin: 'http://game.example' }, packaged), destination({ origin: 'https://game.example:8443' }, packaged)]) {
      expect(result.url.href).not.toContain(KEY);
      expect(result.protectedSite).toBe(false);
    }
  });

  it('reads pad edges, not held buttons or resting axes', () => {
    const input = context.tvMenuInput!;
    const pad = (pressed: number[] = [], axes = [0, 0, 0, 0]): PadSample =>
      ({ buttons: Array.from({ length: 17 }, (_, i) => pressed.includes(i)), axes });
    const hat = (value: number) => pad([], [0, 0, 0, -1, -1, 0, 0, 0, 0, value]);
    expect(input(pad(), pad([0]))).toBe('open');
    expect(input(pad([0]), pad([0]))).toBe('');
    expect(input(pad(), pad([15]))).toBe('local');
    expect(input(pad(), pad([14]))).toBe('live');
    expect(input(pad(), pad([], [0.9, 0, 0, 0]))).toBe('local');
    expect(input(pad([], [0.9, 0, 0, 0]), pad([], [0.95, 0, 0, 0]))).toBe('');
    // Pads without a standard mapping report the D-pad as a hat, triggers resting at -1.
    expect(input(hat(1.29), hat(1.29))).toBe('');
    expect(input(hat(0), hat(1.29))).toBe('');
    expect(input(hat(1.29), hat(-0.43))).toBe('local');
    expect(input(hat(1.29), hat(0.71))).toBe('live');
    expect(input(hat(0.71), hat(1.29))).toBe('');
  });
});

describe('TV package and launch settings', () => {
  const local = { HOST_IP: '192.0.2.5' };
  const live = { TV_ORIGIN: 'https://game.example' };

  it('stays address-free without a live origin', () => {
    expect(packagedServers(local)).toBeNull();
    expect(packagedServers({})).toBeNull();
  });

  it('bakes in the live origin, and the computer when both are set', () => {
    expect(packagedServers(live)).toEqual({ origin: 'https://game.example' });
    expect(packagedServers({ ...live, ...local, WS_PORT: '18090', TV_ENTER_KEY: KEY })).toEqual({
      origin: 'https://game.example', enterKey: KEY, local: { origin: 'http://192.0.2.5:8180', proxyPort: '18090' },
    });
  });

  it('rejects unusable enter keys without repeating them', () => {
    const attempt = (env: Record<string, string>) => {
      try { packagedServers(env); } catch (error) { return (error as Error).message; }
      return 'accepted';
    };
    for (const bad of ['short', 'has/slash/0123456789', 'has%2e%2e0123456789', '../../../../jamera.html']) {
      expect(attempt({ ...live, TV_ENTER_KEY: bad })).toMatch(/16 to 128/);
      expect(attempt({ ...live, TV_ENTER_KEY: bad })).not.toContain(bad);
    }
    expect(attempt({ TV_ORIGIN: 'http://game.example', TV_ENTER_KEY: KEY })).toMatch(/https/);
    expect(attempt({ TV_ENTER_KEY: KEY })).toMatch(/TV_ORIGIN/);
  });

  it('launches live by default, either one on request, and never passes the key', () => {
    const both = { ...live, ...local, TV_ENTER_KEY: KEY };
    expect(launchServer(both)).toEqual({ origin: 'https://game.example' });
    expect(launchServer(both, ['--live'])).toEqual({ origin: 'https://game.example' });
    expect(launchServer(both, ['--local'])).toEqual({ origin: 'http://192.0.2.5:8180', proxyPort: '8090' });
    expect(launchServer(local)).toEqual({ origin: 'http://192.0.2.5:8180', proxyPort: '8090' });
    expect(() => launchServer(local, ['--live'])).toThrow(/TV_ORIGIN/);
    expect(() => launchServer(live, ['--local'])).toThrow(/HOST_IP/);
    expect(() => launchServer(both, ['--live', '--local'])).toThrow();
  });
});
