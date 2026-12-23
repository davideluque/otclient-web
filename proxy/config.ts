// Every setting comes from the environment and is checked once at start, so a
// typo stops the proxy with a clear message instead of misbehaving later.
import * as net from 'node:net';

export interface ProxyConfig {
  production: boolean;
  wsPort: number;
  /** Undefined listens on all interfaces. */
  wsHost: string | undefined;
  otHost: string;
  loginPort: number;
  gamePort: number;
  allowedOrigins: string[];
  trustedProxies: net.BlockList;
  idleTimeoutMs: number;
  connectTimeoutMs: number;
  heartbeatMs: number;
  /** A client whose unsent data passes this is dropped. */
  maxBufferedBytes: number;
  /** Limits: 0 means unlimited. */
  maxConnections: number;
  maxConnectionsPerIp: number;
  connectsPerIpPerMinute: number;
  loginsPerIpPerMinute: number;
  /** Null switches the sink off. */
  telemetryFile: string | null;
  playtestEnabled: boolean;
  tvDiagnostics: boolean;
}

export class ConfigError extends Error {}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig {
  const problems: string[] = [];
  const production = env['NODE_ENV'] === 'production';

  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (/^\d+$/.test(raw) && value >= min && value <= max) return value;
    problems.push(`${name} must be a whole number from ${min} to ${max}, got ${JSON.stringify(raw)}`);
    return fallback;
  };
  const port = (name: string, fallback: number): number => integer(name, fallback, 1, 65535);
  // Development and the browser tests open many sockets from one address, so
  // limits apply by default only in production.
  const limit = (name: string, inProduction: number): number =>
    integer(name, production ? inProduction : 0, 0, 1_000_000);
  // Timers above 2^31-1 ms fire immediately in Node.
  const duration = (name: string, fallback: number): number => integer(name, fallback, 100, 2 ** 31 - 1);

  const allowedOrigins = list(env['WS_ALLOWED_ORIGINS']);
  if (production && !allowedOrigins.length) {
    problems.push('WS_ALLOWED_ORIGINS is required when NODE_ENV=production, e.g. https://game.example');
  }

  const config: ProxyConfig = {
    production,
    wsPort: port('WS_PORT', 8090),
    wsHost: env['WS_HOST'] || undefined,
    otHost: env['OT_HOST'] || '127.0.0.1',
    loginPort: port('OT_LOGIN_PORT', 7171),
    gamePort: port('OT_GAME_PORT', 7172),
    allowedOrigins,
    trustedProxies: trustedProxies(env['WS_TRUSTED_PROXIES'], problems),
    idleTimeoutMs: duration('WS_IDLE_TIMEOUT_MS', 5 * 60_000),
    connectTimeoutMs: duration('OT_CONNECT_TIMEOUT_MS', 5_000),
    heartbeatMs: duration('WS_HEARTBEAT_MS', 30_000),
    maxBufferedBytes: integer('WS_MAX_BUFFERED_BYTES', 1024 * 1024, 64 * 1024, 1024 ** 3),
    maxConnections: limit('WS_MAX_CONNECTIONS', 200),
    maxConnectionsPerIp: limit('WS_MAX_CONNECTIONS_PER_IP', 20),
    connectsPerIpPerMinute: limit('WS_CONNECTS_PER_IP_PER_MINUTE', 30),
    loginsPerIpPerMinute: limit('WS_LOGINS_PER_IP_PER_MINUTE', 10),
    telemetryFile: env['TELEMETRY_FILE'] || (production ? null : 'telemetry.jsonl'),
    playtestEnabled: !production || !!env['PLAYTEST_FILE'],
    tvDiagnostics: env['TV_DIAGNOSTICS'] === '1',
  };
  if (problems.length) throw new ConfigError(problems.join('\n'));
  return config;
}

function list(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Addresses or CIDR ranges; `none` trusts nobody. */
function trustedProxies(value: string | undefined, problems: string[]): net.BlockList {
  const trusted = new net.BlockList();
  const entries = list(value);
  if (entries.length === 1 && entries[0] === 'none') return trusted;
  for (const entry of entries.length ? entries : ['127.0.0.0/8', '::1']) {
    const [address, prefix, extra] = entry.split('/');
    const family = net.isIP(address);
    const bits = family === 4 ? 32 : 128;
    const length = prefix === undefined ? bits : /^\d{1,3}$/.test(prefix) ? Number(prefix) : -1;
    if (!family || extra !== undefined || length < 0 || length > bits) {
      problems.push(`WS_TRUSTED_PROXIES has an invalid address or range: ${JSON.stringify(entry)}`);
      continue;
    }
    trusted.addSubnet(address, length, family === 4 ? 'ipv4' : 'ipv6');
  }
  return trusted;
}
