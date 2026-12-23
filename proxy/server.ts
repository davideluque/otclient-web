// WebSocket ↔ TCP bridge for the OT server. Deployment posture: this is a
// development/self-hosted tool with no authentication — it must sit on
// localhost or behind a TLS-terminating, access-controlled front (and the
// page must then use wss://). For anything reachable from other machines,
// set WS_ALLOWED_ORIGINS so arbitrary websites can't drive the bridge from
// a visitor's browser.
import { WebSocketServer, WebSocket } from 'ws';
import * as net from 'node:net';
import * as http from 'node:http';
import { handleTVReport } from './tvDiagnostics';
import { handlePlaytest, playtestFile } from './playtest';
import { controlReply, helloMessage, TurnaroundTracker, wantsProbe } from './latencyProbe';
import { createProfile76 } from './turnaround76';
import * as fs from 'node:fs';

const WS_PORT = parseInt(process.env['WS_PORT'] ?? '8090', 10);
// Bind address. Unset = all interfaces (unchanged default). Behind nginx on a
// server, set WS_HOST=127.0.0.1 so only the reverse proxy can reach it.
const WS_HOST = process.env['WS_HOST'] || undefined;
const OT_HOST = process.env['OT_HOST'] ?? '127.0.0.1';
const OT_LOGIN_PORT = parseInt(process.env['OT_LOGIN_PORT'] ?? '7171', 10);
const OT_GAME_PORT = parseInt(process.env['OT_GAME_PORT'] ?? '7172', 10);

// One OT frame is a U16 length prefix + up to 0xffff payload bytes, so the
// largest legitimate WS message is exactly 2 + 0xffff. Anything bigger is
// not OT traffic; cap it instead of buffering it.
const MAX_PAYLOAD_BYTES = 2 + 0xffff;

// In-game clients ping every few seconds, so a quiet socket this long is
// dead weight — likely an abandoned tab or a probe holding a TCP slot open.
const IDLE_TIMEOUT_MS = parseInt(process.env['WS_IDLE_TIMEOUT_MS'] ?? `${5 * 60_000}`, 10);

// Comma-separated Origin allowlist. Empty = allow all (local development).
const ALLOWED_ORIGINS = (process.env['WS_ALLOWED_ORIGINS'] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const TARGET_PORTS: Record<string, number> = {
  '/login': OT_LOGIN_PORT,
  '/game': OT_GAME_PORT,
};

// Telemetry sink: the client batches walk/render events and POSTs them
// here; each event is appended as one JSONL line for offline analysis
// (tail/jq/scripts). Dev tooling — same trust posture as the bridge
// itself (localhost or access-controlled front).
const TELEMETRY_FILE = process.env['TELEMETRY_FILE'] ?? 'telemetry.jsonl';
const TELEMETRY_MAX_BODY = 256 * 1024;

// Playtest sink (?playtest=1 clients): checklist measurements and the
// player's verdicts, appended as JSONL — see proxy/playtest.ts.
const PLAYTEST_FILE = playtestFile();

function handleTelemetry(req: http.IncomingMessage, res: http.ServerResponse): void {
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
      fs.appendFile(TELEMETRY_FILE, lines + '\n', (err) => {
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

const httpServer = http.createServer((req, res) => {
  if (process.env.TV_DIAGNOSTICS === '1' && ['/tv/report','/tv/log'].includes(req.url ?? '')) {
    void handleTVReport(req, res, ALLOWED_ORIGINS);
    return;
  }
  if ((req.url ?? '').split('?')[0] === '/playtest') {
    void handlePlaytest(req, res, ALLOWED_ORIGINS, PLAYTEST_FILE).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
    return;
  }
  if ((req.url ?? '').split('?')[0] === '/telemetry') {
    handleTelemetry(req, res);
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_PAYLOAD_BYTES });
httpServer.listen(WS_PORT, WS_HOST, () => {
  if (process.env.TV_DIAGNOSTICS === '1') process.send?.('tv-proxy-listening');
});

console.log(`WebSocket proxy listening on ws://${WS_HOST ?? '0.0.0.0'}:${WS_PORT}`);
console.log(`Telemetry sink: POST /telemetry → ${TELEMETRY_FILE}`);
console.log(`Playtest sink: POST /playtest → ${PLAYTEST_FILE}`);
console.log(`Forwarding to OT server at ${OT_HOST}:${OT_LOGIN_PORT} (login) / ${OT_GAME_PORT} (game)`);
if (ALLOWED_ORIGINS.length) console.log(`Origin allowlist: ${ALLOWED_ORIGINS.join(', ')}`);

wss.on('connection', (ws: WebSocket, req) => {
  // Exact-path routing only. The old `path.includes('game')` heuristic
  // silently mapped any unknown path to the login port — refuse instead.
  const path = (req.url ?? '').split('?')[0];
  if (process.env.TV_DIAGNOSTICS === '1' && path === '/tv/ping' && ALLOWED_ORIGINS.includes(req.headers.origin ?? '')) {
    const timeout = setTimeout(() => ws.terminate(), 5000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('error', () => ws.terminate());
    ws.once('message', (data) => { if (data.toString() === 'ping') ws.send('pong'); ws.close(); });
    return;
  }
  const targetPort = TARGET_PORTS[path];
  if (targetPort === undefined) {
    console.warn(`Rejected connection: unknown path ${req.url}`);
    ws.close(1008, 'unknown path');
    return;
  }

  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.length && (!origin || !ALLOWED_ORIGINS.includes(origin))) {
    console.warn(`Rejected connection: origin ${origin ?? '<none>'} not in allowlist`);
    ws.close(1008, 'origin not allowed');
    return;
  }

  console.log(`New connection → ${OT_HOST}:${targetPort} (${path})`);

  // ?probe=1 (client metrics mode): answer latency pings on this socket
  // and time server turnaround — see proxy/latencyProbe.ts. Null otherwise,
  // so the forwarding path below pays one null check per message.
  const probe = wantsProbe(req.url) ? new TurnaroundTracker(createProfile76()) : null;
  const connectStart = performance.now();
  const tcp = net.createConnection({ host: OT_HOST, port: targetPort, noDelay: true });

  // Drop sockets with no traffic in either direction for IDLE_TIMEOUT_MS.
  let idleTimer: NodeJS.Timeout | undefined;
  const bumpIdle = (): void => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      console.log(`Idle timeout (${path}) — closing`);
      ws.close(1001, 'idle timeout');
      tcp.destroy();
    }, IDLE_TIMEOUT_MS);
  };
  bumpIdle();

  tcp.on('connect', () => {
    console.log(`TCP connected to ${OT_HOST}:${targetPort}`);
    if (probe && ws.readyState === WebSocket.OPEN) ws.send(helloMessage(performance.now() - connectStart));
  });

  // Forward TCP → WebSocket
  tcp.on('data', (data: Buffer) => {
    bumpIdle();
    probe?.received(data, performance.now());
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  });

  // Forward WebSocket → TCP. Game bytes are binary frames; a text frame is
  // a probe control message and never reaches the OT server.
  ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    bumpIdle();
    if (!isBinary) {
      const reply = probe ? controlReply(String(data), probe) : null;
      if (reply && ws.readyState === WebSocket.OPEN) ws.send(reply);
      return;
    }
    const bytes = data instanceof ArrayBuffer ? Buffer.from(data) : Array.isArray(data) ? Buffer.concat(data) : data;
    probe?.sent(bytes, performance.now());
    if (tcp.writable) tcp.write(bytes);
  });

  // Cleanup on close
  tcp.on('close', () => {
    console.log('TCP connection closed');
    ws.close();
  });

  tcp.on('error', (err: Error) => {
    console.error('TCP error:', err.message);
    ws.close();
  });

  ws.on('close', () => {
    console.log('WebSocket closed');
    clearTimeout(idleTimer);
    tcp.destroy();
  });

  ws.on('error', (err: Error) => {
    console.error('WebSocket error:', err.message);
    clearTimeout(idleTimer);
    tcp.destroy();
  });
});
