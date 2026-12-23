// Starts the WebSocket ↔ TCP bridge (proxy/bridge.ts) with settings from the
// environment (proxy/config.ts). The bridge has no authentication: it must sit
// on localhost or behind a TLS-terminating, access-controlled front (and the
// page must then use wss://). For anything reachable from other machines, set
// NODE_ENV=production, which requires WS_ALLOWED_ORIGINS so arbitrary websites
// can't drive the bridge from a visitor's browser, turns the connection limits
// on and the development sinks off. See docs/hosting.md.
import type * as http from 'node:http';
import * as fs from 'node:fs';
import { createBridge } from './bridge';
import { ConfigError, readConfig, type ProxyConfig } from './config';
import { handlePlaytest, playtestFile } from './playtest';
import { handleTVReport } from './tvDiagnostics';

/** sysexits EX_CONFIG: the service unit does not restart on this one. */
const EXIT_CONFIG = 78;

function configOrExit(): ProxyConfig {
  try {
    return readConfig();
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(`Proxy not started:\n${err.message}`);
    process.exit(EXIT_CONFIG);
  }
}
const config = configOrExit();

// Playtest sink (?playtest=1 clients): checklist measurements and the
// player's verdicts, appended as JSONL — see proxy/playtest.ts.
const PLAYTEST_FILE = playtestFile();

// Telemetry sink: the client batches walk/render events and POSTs them
// here; each event is appended as one JSONL line for offline analysis
// (tail/jq/scripts). Dev tooling, off in production unless TELEMETRY_FILE is set.
const TELEMETRY_MAX_BODY = 256 * 1024;

function handleTelemetry(req: http.IncomingMessage, res: http.ServerResponse, file: string): void {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, cors);
    res.end();
    return;
  }
  let body = '';
  let overflow = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > TELEMETRY_MAX_BODY) {
      overflow = true;
      req.destroy();
    }
  });
  req.on('end', () => {
    if (overflow) return;
    try {
      const events = JSON.parse(body);
      if (!Array.isArray(events)) throw new Error('expected an array');
      const received = Date.now();
      const lines = events
        .slice(0, 500)
        .map((e) => JSON.stringify({ received, ...e }))
        .join('\n');
      fs.appendFile(file, lines + '\n', (err) => {
        if (err) console.warn('telemetry write failed:', err.message);
      });
      res.writeHead(204, cors);
      res.end();
    } catch {
      res.writeHead(400, cors);
      res.end();
    }
  });
}

const bridge = createBridge(config, (req, res) => {
  const path = (req.url ?? '').split('?')[0];
  if (path === '/healthz') {
    res.writeHead(200);
    res.end();
    return;
  }
  if (config.tvDiagnostics && ['/tv/report', '/tv/log'].includes(req.url ?? '')) {
    void handleTVReport(req, res, config.allowedOrigins);
    return;
  }
  if (config.playtestEnabled && path === '/playtest') {
    void handlePlaytest(req, res, config.allowedOrigins, PLAYTEST_FILE).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
    return;
  }
  if (config.telemetryFile && path === '/telemetry') {
    handleTelemetry(req, res, config.telemetryFile);
    return;
  }
  res.writeHead(404);
  res.end();
});

bridge.server.listen(config.wsPort, config.wsHost, () => {
  if (config.tvDiagnostics) process.send?.('tv-proxy-listening');
});

console.log(`WebSocket proxy listening on ws://${config.wsHost ?? '0.0.0.0'}:${config.wsPort}`);
if (config.telemetryFile) console.log(`Telemetry sink: POST /telemetry → ${config.telemetryFile}`);
if (config.playtestEnabled) console.log(`Playtest sink: POST /playtest → ${PLAYTEST_FILE}`);
console.log(`Forwarding to OT server at ${config.otHost}:${config.loginPort} (login) / ${config.gamePort} (game)`);
if (config.allowedOrigins.length) console.log(`Origin allowlist: ${config.allowedOrigins.join(', ')}`);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  // Once: a second signal while closing kills the process the default way.
  process.once(signal, () => {
    console.log(`${signal}: closing`);
    void bridge.shutdown().then(() => process.exit(0));
  });
}
