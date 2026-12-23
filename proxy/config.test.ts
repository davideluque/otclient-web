import { describe, expect, it } from 'vitest';
import { ConfigError, readConfig } from './config';

const PRODUCTION = { NODE_ENV: 'production', WS_ALLOWED_ORIGINS: 'https://game.example' };

describe('readConfig', () => {
  it('keeps the development defaults: all interfaces, no limits, sinks on', () => {
    expect(readConfig({})).toMatchObject({
      wsPort: 8090, wsHost: undefined, otHost: '127.0.0.1', loginPort: 7171, gamePort: 7172, allowedOrigins: [],
      idleTimeoutMs: 300_000, maxConnections: 0, maxConnectionsPerIp: 0, connectsPerIpPerMinute: 0,
      loginsPerIpPerMinute: 0, telemetryFile: 'telemetry.jsonl', playtestEnabled: true,
    });
  });

  it('refuses to run in production without an origin allowlist', () => {
    expect(() => readConfig({ NODE_ENV: 'production' })).toThrow(/WS_ALLOWED_ORIGINS is required/);
    expect(() => readConfig({ NODE_ENV: 'production', WS_ALLOWED_ORIGINS: ' , ' })).toThrow(ConfigError);
  });

  it('turns limits on and the sinks off in production', () => {
    expect(readConfig(PRODUCTION)).toMatchObject({
      maxConnections: 200, maxConnectionsPerIp: 20, connectsPerIpPerMinute: 30, loginsPerIpPerMinute: 10,
      telemetryFile: null, playtestEnabled: false,
    });
    expect(readConfig({ ...PRODUCTION, TELEMETRY_FILE: 't.jsonl', PLAYTEST_FILE: 'p.jsonl', WS_MAX_CONNECTIONS: '0' }))
      .toMatchObject({ telemetryFile: 't.jsonl', playtestEnabled: true, maxConnections: 0 });
  });

  it('names every bad number', () => {
    const run = (): unknown => readConfig({ WS_PORT: '80x', OT_GAME_PORT: '70000', WS_MAX_CONNECTIONS: '-1', WS_IDLE_TIMEOUT_MS: '1e3' });
    for (const name of ['WS_PORT', 'OT_GAME_PORT', 'WS_MAX_CONNECTIONS', 'WS_IDLE_TIMEOUT_MS']) {
      expect(run).toThrow(new RegExp(`${name} must be a whole number`));
    }
  });

  it('reads trusted proxies as addresses and ranges', () => {
    const { trustedProxies: byDefault } = readConfig({});
    expect(byDefault.check('127.0.0.1')).toBe(true);
    expect(byDefault.check('::1', 'ipv6')).toBe(true);
    expect(byDefault.check('192.0.2.1')).toBe(false);
    const { trustedProxies: custom } = readConfig({ WS_TRUSTED_PROXIES: '192.0.2.0/24, 2001:db8::1' });
    expect(custom.check('192.0.2.99')).toBe(true);
    expect(custom.check('2001:db8::1', 'ipv6')).toBe(true);
    expect(custom.check('127.0.0.1')).toBe(false);
    expect(readConfig({ WS_TRUSTED_PROXIES: 'none' }).trustedProxies.check('127.0.0.1')).toBe(false);
    for (const bad of ['localhost', '10.0.0.0/33', '10.0.0.0/', '1.2.3.4/8/8']) {
      expect(() => readConfig({ WS_TRUSTED_PROXIES: bad })).toThrow(/WS_TRUSTED_PROXIES/);
    }
  });
});
