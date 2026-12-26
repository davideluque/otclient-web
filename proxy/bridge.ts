// WebSocket ↔ TCP bridge for the OT server. The TCP target is OT_HOST and its
// two ports, nothing else: the request path only picks between the two, and no
// path, query, header or frame can name another host or port. /ping answers
// pings and connects to nothing.
//
// Close codes and reasons, which the browser client reads:
//   1000 'game session ended'       the game server ended an established session (also after a login)
//   1001 'idle timeout'             no game traffic in either direction for WS_IDLE_TIMEOUT_MS
//   1008 'unknown path' | 'origin not allowed'      misconfiguration, retrying will not help
//   1009                            a frame larger than any OT packet
//   1011 'game server unavailable'  the TCP connection failed or timed out
//   1012 'proxy restarting'         reconnect in a moment
//   1013 a connection limit         the reason is a short sentence that can be shown to the player
//   1006 (no close frame)           dropped: no heartbeat answer, or too slow to take its data
import { randomBytes } from 'node:crypto';
import * as http from 'node:http';
import * as net from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { AnswerClock } from './answerClock';
import { clientIp, limitKey, logSafe } from './clientIp';
import type { ProxyConfig } from './config';
import { controlReply, helloMessage, TurnaroundTracker, wantsProbe } from './latencyProbe';
import { ConnectionLimits } from './limits';
import { LoopWatch } from './loopWatch';
import { answerPings } from './pingSocket';
import { createProfile76 } from './turnaround76';

// One OT frame is a U16 length prefix + up to 0xffff payload bytes, so the
// largest legitimate WS message is exactly 2 + 0xffff. Anything bigger is
// not OT traffic; cap it instead of buffering it.
const MAX_PAYLOAD_BYTES = 2 + 0xffff;
/** How long a refused client may take to finish the close handshake. */
const REFUSED_LINGER_MS = 2_000;
/** How long shutdown waits for clients to receive their close frame. */
const SHUTDOWN_MS = 1_000;

interface Session {
  ws: WebSocket;
  /** False from one heartbeat ping until its pong. */
  alive: boolean;
  /** Closes politely (code) or at once (null), remembering why for the log. */
  end(code: number | null, reason: string): void;
}

export interface Bridge {
  server: http.Server;
  /** Stops accepting, tells every client the proxy is restarting, resolves when they are gone. */
  shutdown(): Promise<void>;
}

export function createBridge(
  config: ProxyConfig,
  onRequest: http.RequestListener,
  log: (line: string) => void = console.log,
): Bridge {
  const targetPorts = new Map([['/login', config.loginPort], ['/game', config.gamePort]]);
  const limits = new ConnectionLimits(config);
  // Counted apart, so measuring never takes a place from a player.
  const pingLimits = new ConnectionLimits(config);
  const loop = new LoopWatch();
  const sessions = new Set<Session>();
  const logRefusal = throttled(log);
  let heartbeat: NodeJS.Timeout | undefined;
  let closing = false;
  let warnedNoOutsideIp = false;

  const server = http.createServer(onRequest);
  // Node's HTTP server and ws both set TCP_NODELAY on the client side. Never
  // compress: it would add delay, and encrypted frames do not shrink anyway.
  const wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD_BYTES, perMessageDeflate: false });

  const beat = (): void => {
    for (const session of sessions) {
      // A paused socket cannot deliver its pong; the idle timeout covers it.
      if (session.ws.isPaused) continue;
      if (!session.alive) {
        session.end(null, 'no heartbeat answer');
        continue;
      }
      session.alive = false;
      session.ws.ping();
    }
  };

  const track = (session: Session): void => {
    sessions.add(session);
    heartbeat ??= setInterval(beat, config.heartbeatMs).unref();
    session.ws.on('pong', () => { session.alive = true; });
    session.ws.once('close', () => sessions.delete(session));
  };

  const openPingSocket = (ws: WebSocket, key: string): void => {
    const session: Session = {
      ws,
      alive: true,
      end: (code, reason) => { if (code === null) ws.terminate(); else ws.close(code, reason); },
    };
    track(session);
    const idleTimer = setTimeout(() => session.end(1001, 'idle timeout'), config.idleTimeoutMs);
    ws.on('message', () => idleTimer.refresh());
    ws.once('close', () => {
      clearTimeout(idleTimer);
      pingLimits.release(key);
    });
    answerPings(ws, loop);
  };

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    // A socket error is always followed by 'close', which does the cleanup.
    ws.on('error', () => {});
    const ip = clientIp(req, config.trustedProxies);
    // Exact paths only: anything unknown is refused, never mapped to a default.
    const path = (req.url ?? '').split('?')[0];

    const refuse = (code: number, reason: string): void => {
      logRefusal(`refused ip=${ip} path=${logSafe(path)} code=${code} reason="${reason}"`);
      ws.close(code, reason);
      const timer = setTimeout(() => ws.terminate(), REFUSED_LINGER_MS);
      ws.once('close', () => clearTimeout(timer));
    };

    if (closing) return refuse(1012, 'proxy restarting');
    const origin = req.headers.origin;
    if (config.tvDiagnostics && path === '/tv/ping' && config.allowedOrigins.includes(origin ?? '')) {
      answerTvPing(ws);
      return;
    }
    const targetPort = targetPorts.get(path);
    if (targetPort === undefined && path !== '/ping') return refuse(1008, 'unknown path');
    if (config.allowedOrigins.length && !config.allowedOrigins.includes(origin ?? '')) {
      return refuse(1008, 'origin not allowed');
    }
    if (config.production && !warnedNoOutsideIp && ip !== 'unknown'
      && config.trustedProxies.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4')) {
      warnedNoOutsideIp = true;
      log('Warning: a connection came through the trusted proxy without an outside address. Unless it was made on this machine, the reverse proxy does not send X-Real-IP, and all players share one address and its limits.');
    }
    const key = limitKey(ip);
    const refusal = (targetPort === undefined ? pingLimits : limits).admit(key, path === '/login', performance.now());
    if (refusal) return refuse(1013, refusal);
    if (targetPort === undefined) return openPingSocket(ws, key);

    const id = randomBytes(4).toString('hex');
    const openedAt = performance.now();
    log(`[${id}] open ip=${ip} path=${path}`);

    // ?probe=1 (the game client asks for it, see latencyProbe.ts): answer latency pings on this socket
    // and time server turnaround — see proxy/latencyProbe.ts. Null otherwise,
    // so the forwarding path below pays one null check per message.
    const probe = wantsProbe(req.url) ? new TurnaroundTracker(createProfile76()) : null;
    const clock = new AnswerClock();
    const tcp = net.createConnection({ host: config.otHost, port: targetPort, noDelay: true });
    let connected = false;
    let endReason = '';

    const stop = (reason: string): void => {
      endReason ||= reason;
      clearTimeout(connectTimer);
      clearTimeout(idleTimer);
      tcp.destroy();
    };
    const session: Session = {
      ws,
      alive: true,
      end(code, reason) {
        stop(reason);
        if (code === null) ws.terminate();
        else ws.close(code, reason);
      },
    };
    track(session);

    const connectTimer = setTimeout(() => {
      endReason = 'game server connect timeout';
      session.end(1011, 'game server unavailable');
    }, config.connectTimeoutMs);
    // refresh() restarts the same timer, so a message costs no allocation.
    const idleTimer = setTimeout(() => session.end(1001, 'idle timeout'), config.idleTimeoutMs);

    const toClient = (data: Buffer | string): void => {
      if (ws.readyState !== WebSocket.OPEN) return;
      // Game data cannot be skipped, so a client this far behind is dropped.
      if (ws.bufferedAmount > config.maxBufferedBytes) session.end(null, 'client too slow');
      else ws.send(data);
    };

    tcp.on('connect', () => {
      connected = true;
      clearTimeout(connectTimer);
      if (probe) toClient(helloMessage(performance.now() - openedAt));
    });

    tcp.on('data', (data: Buffer) => {
      idleTimer.refresh();
      if (probe) {
        const now = performance.now();
        clock.arrived(data.length, now);
        probe.received(data, now);
      }
      toClient(data);
    });

    // Game bytes are binary frames; a text frame is a probe control message
    // and never reaches the OT server.
    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      idleTimer.refresh();
      if (!isBinary) {
        const reply = probe ? controlReply(String(data), probe, clock) : null;
        if (reply) toClient(reply);
        return;
      }
      const bytes = data instanceof ArrayBuffer ? Buffer.from(data) : Array.isArray(data) ? Buffer.concat(data) : data;
      if (probe) {
        const now = performance.now();
        clock.sent(now);
        probe.sent(bytes, now);
      }
      // Stop reading from the client while the game server is behind.
      if (tcp.writable && tcp.write(bytes) === false) ws.pause();
    });
    tcp.on('drain', () => ws.resume());

    let tcpError = '';
    tcp.on('error', (err: NodeJS.ErrnoException) => { tcpError = err.code ?? 'error'; });
    tcp.on('close', () => {
      endReason ||= (connected ? 'game server ended the session' : 'game server unavailable') + (tcpError && ` (${tcpError})`);
      // A paused socket would never read the client's close frame.
      ws.resume();
      // A reset still counts as an ordinary end: the server closes that way
      // when a client packet was still unread, for example at logout.
      if (connected) session.end(1000, 'game session ended');
      else session.end(1011, 'game server unavailable');
    });

    ws.on('close', (code: number) => {
      stop(`client closed (${code})`);
      limits.release(key, path === '/login' && !connected);
      const seconds = ((performance.now() - openedAt) / 1000).toFixed(1);
      log(`[${id}] closed ip=${ip} path=${path} duration=${seconds}s reason="${endReason}"`);
    });
  });

  return {
    server,
    async shutdown() {
      closing = true;
      clearInterval(heartbeat);
      server.close();
      for (const session of sessions) session.end(1012, 'proxy restarting');
      const deadline = performance.now() + SHUTDOWN_MS;
      while (sessions.size && performance.now() < deadline) await new Promise((r) => setTimeout(r, 10));
      for (const session of sessions) session.end(null, 'proxy restarting');
      server.closeAllConnections();
    },
  };
}

function answerTvPing(ws: WebSocket): void {
  const timeout = setTimeout(() => ws.terminate(), 5000);
  ws.once('close', () => clearTimeout(timeout));
  ws.once('message', (data) => { if (data.toString() === 'ping') ws.send('pong'); ws.close(); });
}

/** At most one line a second, so a flood of refused connections cannot fill the log. */
function throttled(log: (line: string) => void): (line: string) => void {
  let nextAt = 0;
  let skipped = 0;
  return (line) => {
    const now = performance.now();
    if (now < nextAt) {
      skipped++;
      return;
    }
    log(skipped ? `${line} (and ${skipped} more refused since the last line)` : line);
    nextAt = now + 1000;
    skipped = 0;
  };
}
