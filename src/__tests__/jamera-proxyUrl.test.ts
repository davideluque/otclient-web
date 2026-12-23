import { describe, expect, it } from 'vitest';
import { defaultProxyUrl, resolveProxyOverride, resolveServer, switchedServerUrl, type ServerSources } from '../lib/jamera/proxyUrl';

function page(hostname: string): Pick<Location, 'hostname'> {
  return { hostname };
}

describe('resolveProxyOverride', () => {
  it('ignores missing, blank, malformed, and non-WebSocket overrides', () => {
    expect(resolveProxyOverride(null, page('official.example'))).toBeUndefined();
    expect(resolveProxyOverride('   ', page('official.example'))).toBeUndefined();
    expect(resolveProxyOverride('not a url', page('official.example'))).toBeUndefined();
    expect(resolveProxyOverride('https://official.example:8090', page('official.example'))).toBeUndefined();
  });

  it('rejects remote proxy hosts controlled by the query string', () => {
    expect(resolveProxyOverride('wss://attacker.example', page('official.example'))).toBeUndefined();
  });

  it('allows loopback proxy overrides for local development', () => {
    expect(resolveProxyOverride('ws://localhost:8090/', page('official.example'))).toBe('ws://localhost:8090');
    expect(resolveProxyOverride('ws://127.42.0.1:8090', page('official.example'))).toBe('ws://127.42.0.1:8090');
    expect(resolveProxyOverride('ws://[::1]:8090', page('official.example'))).toBe('ws://[::1]:8090');
  });

  it('allows same-host proxy overrides for trusted deployments', () => {
    expect(resolveProxyOverride('wss://official.example:8443', page('official.example'))).toBe(
      'wss://official.example:8443',
    );
  });
});

describe('defaultProxyUrl', () => {
  it('uses the page host bridge on :8090 in dev (so LAN testing needs no override)', () => {
    expect(defaultProxyUrl({ protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' }, true)).toBe(
      'ws://localhost:8090',
    );
    expect(defaultProxyUrl({ protocol: 'http:', host: '192.168.1.5:5173', hostname: '192.168.1.5' }, true)).toBe(
      'ws://192.168.1.5:8090',
    );
  });

  it('brackets IPv6 page hosts when building the dev WebSocket URL', () => {
    expect(defaultProxyUrl({ protocol: 'http:', host: '[::1]:5173', hostname: '::1' }, true)).toBe(
      'ws://[::1]:8090',
    );
    expect(defaultProxyUrl({ protocol: 'http:', host: '[::1]:5173', hostname: '[::1]' }, true)).toBe(
      'ws://[::1]:8090',
    );
  });

  it('defaults to the same origin over wss on an https production page', () => {
    expect(defaultProxyUrl({ protocol: 'https:', host: 'tibia.example', hostname: 'tibia.example' }, false)).toBe(
      'wss://tibia.example',
    );
  });

  it('preserves a non-default port and falls back to ws on a plain-http page', () => {
    expect(defaultProxyUrl({ protocol: 'http:', host: 'box.local:8080', hostname: 'box.local' }, false)).toBe(
      'ws://box.local:8080',
    );
  });
});

describe('resolveServer', () => {
  const LIVE = 'wss://game.example/ws';
  function storage(initial?: string) {
    const values = new Map(initial === undefined ? [] : [['jamera.server', initial]]);
    return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  }
  const dev = (over: Partial<ServerSources> = {}) => resolveServer({
    search: '', location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
    isDev: true, liveServer: LIVE, storage: storage(), ...over,
  });
  const prod = (over: Partial<ServerSources> = {}) => resolveServer({
    search: '', location: { protocol: 'https:', host: 'game.example', hostname: 'game.example' },
    isDev: false, storage: storage(), ...over,
  });

  it('uses only the local bridge on a dev server without a live address', () => {
    for (const search of ['', '?server=live', '?server=local']) {
      expect(dev({ liveServer: undefined, search, storage: storage('live') }))
        .toEqual({ url: 'ws://localhost:8090', selected: 'local', canSwitch: false });
    }
  });

  it('defaults to live as soon as a live address is configured', () => {
    expect(dev()).toEqual({ url: LIVE, selected: 'live', canSwitch: true });
    expect(dev({ search: '?server=local' })).toEqual({ url: 'ws://localhost:8090', selected: 'local', canSwitch: true });
    expect(dev({ search: '?server=local', localServer: 'ws://127.0.0.1:9000/' }).url).toBe('ws://127.0.0.1:9000');
  });

  it('remembers the choice on the device', () => {
    const device = storage();
    dev({ search: '?server=local', storage: device });
    expect(dev({ storage: device }).selected).toBe('local');
    dev({ search: '?server=live', storage: device });
    expect(dev({ storage: device }).selected).toBe('live');
  });

  it('works without device storage', () => {
    const broken = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
    for (const none of [null, broken]) {
      expect(dev({ storage: none }).selected).toBe('live');
      expect(dev({ search: '?server=local', storage: none }).selected).toBe('local');
    }
  });

  it('plays from the page origin in production, or from the configured live address', () => {
    expect(prod()).toEqual({ url: 'wss://game.example', selected: 'live', canSwitch: false });
    expect(prod({ liveServer: 'wss://play.example/ws' }).url).toBe('wss://play.example/ws');
  });

  it('shows the switch in production only on a device that asked for the local server once', () => {
    const device = storage();
    expect(prod({ search: '?server=live', storage: device }).canSwitch).toBe(false);
    expect(prod({ storage: device }).canSwitch).toBe(false);
    expect(prod({ search: '?server=local', storage: device }))
      .toEqual({ url: 'ws://localhost:8090', selected: 'local', canSwitch: true });
    expect(prod({ search: '?server=live', storage: device }))
      .toEqual({ url: 'wss://game.example', selected: 'live', canSwitch: true });
    expect(prod({ storage: device }).canSwitch).toBe(true);
  });

  it('never takes an address from ?server= or the remembered choice', () => {
    for (const value of ['wss://attacker.example', 'attacker.example', 'LIVE', '__proto__']) {
      expect(prod({ search: '?server=' + encodeURIComponent(value) }).url).toBe('wss://game.example');
      expect(prod({ storage: storage(value) }).url).toBe('wss://game.example');
      expect(dev({ search: '?server=' + encodeURIComponent(value) }).url).toBe(LIVE);
    }
  });

  it('lets a valid ?proxy= win and hides the switch, but ignores a rejected one', () => {
    expect(dev({ search: '?proxy=ws://127.0.0.1:18090&server=live' }))
      .toEqual({ url: 'ws://127.0.0.1:18090', selected: 'local', canSwitch: false });
    expect(dev({ search: '?proxy=wss://attacker.example' })).toEqual({ url: LIVE, selected: 'live', canSwitch: true });
  });

  it('knows that a ?proxy= on the live host is the live server', () => {
    expect(prod({ search: '?proxy=wss://game.example/ws' }).selected).toBe('live');
  });

  it('ignores configured addresses that are not plain WebSocket URLs', () => {
    for (const bad of ['https://game.example', 'game.example', 'wss://user:pw@game.example', 'wss://game.example/?x=1', '  ']) {
      expect(dev({ liveServer: bad })).toEqual({ url: 'ws://localhost:8090', selected: 'local', canSwitch: false });
    }
  });

  it('switches by naming the other server, keeping the rest of the address', () => {
    expect(switchedServerUrl('http://localhost:5173/jamera.html?gamepad=1', 'live'))
      .toBe('http://localhost:5173/jamera.html?gamepad=1&server=local');
    expect(switchedServerUrl('http://localhost:5173/jamera.html?server=local', 'local'))
      .toBe('http://localhost:5173/jamera.html?server=live');
  });
});
