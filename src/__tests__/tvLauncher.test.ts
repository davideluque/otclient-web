import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { playtestEndpoint } from '../lib/playtest/recorder';
import { resolveProxyOverride } from '../lib/jamera/proxyUrl';

type Launch = Record<string, string | boolean | undefined>;
type Result = { url: URL; store: Record<string, string> };
// The webOS shell is a plain ES5 script; load it as the TV does, as a global function.
const source = readFileSync(new URL('../../platforms/webos/shell/destination.js', import.meta.url), 'utf8');
const context: { URL: typeof URL; tvDestination?: (p?: Launch, d?: Launch, s?: Launch) => Result } = { URL };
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
