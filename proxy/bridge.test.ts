import { once } from 'node:events';
import * as net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createBridge, type Bridge } from './bridge';
import { readConfig } from './config';

// Real sockets on loopback: a stand-in game server, the bridge and ws clients.
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function gameServer(onSocket: (s: net.Socket) => void = (s) => s.pipe(s)): Promise<{ port: number; sockets: net.Socket[] }> {
  const sockets: net.Socket[] = [];
  const server = net.createServer((s) => { sockets.push(s); s.on('error', () => {}); onSocket(s); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => { sockets.forEach((s) => s.destroy()); server.close(); });
  return { port: (server.address() as net.AddressInfo).port, sockets };
}

async function start(env: Record<string, string>): Promise<{ url: string; log: string[]; bridge: Bridge }> {
  const log: string[] = [];
  const bridge = createBridge(readConfig(env), (_req, res) => res.writeHead(404).end(), (line) => log.push(line));
  bridge.server.listen(0, '127.0.0.1');
  await once(bridge.server, 'listening');
  cleanup.push(() => bridge.shutdown());
  return { url: `ws://127.0.0.1:${(bridge.server.address() as net.AddressInfo).port}`, log, bridge };
}

function connect(url: string, options: object = {}): { ws: WebSocket; closed: Promise<{ code: number; reason: string }> } {
  const ws = new WebSocket(url, options);
  ws.on('error', () => {});
  cleanup.push(() => ws.terminate());
  const closed = once(ws, 'close').then(([code, reason]) => ({ code: code as number, reason: String(reason) }));
  return { ws, closed };
}

const ports = (login: number, game = login): Record<string, string> =>
  ({ OT_LOGIN_PORT: String(login), OT_GAME_PORT: String(game) });

describe('TCP target', () => {
  it('comes from the environment only, whatever the client sends', async () => {
    const login = await gameServer();
    const game = await gameServer();
    const decoy = await gameServer();
    const { url } = await start(ports(login.port, game.port));
    const at = `127.0.0.1:${decoy.port}`;
    const query = `?host=127.0.0.1&port=${decoy.port}&target=${at}&OT_HOST=${at}`;
    const headers = { Host: at, 'X-Forwarded-Host': at, 'X-Forwarded-For': at, 'X-Forwarded-Port': String(decoy.port), 'X-Real-IP': '127.0.0.1', Forwarded: `host=${at}` };

    for (const [path, target] of [['/login', login], ['/game', game]] as const) {
      const { ws } = connect(url + path + query, { headers });
      await once(ws, 'open');
      ws.send(`{"connect":"${at}"}`);
      ws.send(`CONNECT ${at} HTTP/1.1\r\n\r\n`);
      ws.send(Buffer.from('game bytes'));
      const [data] = await once(ws, 'message');
      expect(String(data)).toBe('game bytes');
      expect(target.sockets).toHaveLength(1);
    }
    for (const path of [`/${at}`, `/game/${at}`, `//${at}/game`, '/game%2f', '/GAME', '/constructor', '/']) {
      expect(await connect(url + path, { headers }).closed).toEqual({ code: 1008, reason: 'unknown path' });
    }
    expect([login.sockets.length, game.sockets.length, decoy.sockets.length]).toEqual([1, 1, 0]);
  });
});

describe('closing', () => {
  it('reports an unreachable game server as 1011', async () => {
    const { port } = await gameServer();
    await cleanup.pop()!();
    const { url, log } = await start({ ...ports(port), WS_LOGINS_PER_IP_PER_MINUTE: '1' });
    expect(await connect(`${url}/login`).closed).toEqual({ code: 1011, reason: 'game server unavailable' });
    // Such a try guessed no password, so the next one is not one too many.
    expect(await connect(`${url}/login`).closed).toEqual({ code: 1011, reason: 'game server unavailable' });
    await vi.waitFor(() => expect(log.at(-1)).toMatch(/closed ip=127\.0\.0\.1 path=\/login .*ECONNREFUSED/));
  });

  it('gives up on a TCP connect that hangs', async () => {
    // Swallow only the connect to port 9, so it neither succeeds nor fails.
    const original = net.Socket.prototype.connect;
    const stub = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (this: net.Socket, ...args: unknown[]) {
      const options = [args[0]].flat()[0] as { port?: number };
      return options.port === 9 ? this : original.apply(this, args as never);
    });
    const { url, log } = await start({ ...ports(9), OT_CONNECT_TIMEOUT_MS: '100' });
    try {
      expect(await connect(`${url}/game`).closed).toEqual({ code: 1011, reason: 'game server unavailable' });
      await vi.waitFor(() => expect(log.at(-1)).toContain('connect timeout'));
    } finally { stub.mockRestore(); }
  });

  it('closes normally after the last bytes when the game server ends the session', async () => {
    const { port } = await gameServer((s) => s.end('bye'));
    const { url } = await start(ports(port));
    const { ws, closed } = connect(`${url}/login`);
    const received: string[] = [];
    ws.on('message', (d) => received.push(String(d)));
    expect(await closed).toEqual({ code: 1000, reason: 'game session ended' });
    expect(received.join('')).toBe('bye');
  });

  it('drops the game connection when the client leaves', async () => {
    const { port, sockets } = await gameServer();
    const { url, log } = await start(ports(port));
    const { ws } = connect(`${url}/game`);
    await once(ws, 'open');
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    const gone = once(sockets[0], 'close');
    ws.close(4000, 'secret\nline');
    await gone;
    await vi.waitFor(() => expect(log.at(-1)).toMatch(/duration=\d+\.\ds reason="client closed \(4000\)"$/));
    expect(log.join('\n')).not.toContain('secret');
  });

  it('tells clients about a restart', async () => {
    const { port } = await gameServer();
    const { url, bridge } = await start(ports(port));
    const { ws, closed } = connect(`${url}/game`);
    await once(ws, 'open');
    await bridge.shutdown();
    expect(await closed).toEqual({ code: 1012, reason: 'proxy restarting' });
  });

  it('drops a client that stops answering heartbeats and keeps one that answers', async () => {
    const { port } = await gameServer();
    const { url, log } = await start({ ...ports(port), WS_HEARTBEAT_MS: '100' });
    const good = connect(`${url}/game`);
    const dead = connect(`${url}/game`, { autoPong: false });
    expect((await dead.closed).code).toBe(1006);
    await vi.waitFor(() => expect(log.at(-1)).toContain('no heartbeat answer'));
    expect(good.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('ends an idle session with 1001', async () => {
    const { port } = await gameServer();
    const { url } = await start({ ...ports(port), WS_IDLE_TIMEOUT_MS: '100' });
    expect(await connect(`${url}/game`).closed).toEqual({ code: 1001, reason: 'idle timeout' });
  });
});

describe('backpressure', () => {
  it('drops a client that does not read', async () => {
    const chunk = Buffer.alloc(256 * 1024);
    const { port } = await gameServer((s) => {
      const push = (): void => { while (!s.destroyed && s.write(chunk)); };
      s.on('drain', push);
      push();
    });
    const { url, log } = await start(ports(port));
    const { ws } = connect(`${url}/game`);
    await once(ws, 'open');
    ws.pause();
    await vi.waitFor(() => expect(log.at(-1)).toContain('client too slow'), 5000);
  });

  it('delivers everything to a game server that reads slowly', async () => {
    let received = 0;
    const { port } = await gameServer((s) => {
      s.on('data', (d) => { received += d.length; });
      s.pause();
      setTimeout(() => s.resume(), 200);
    });
    const { url } = await start(ports(port));
    const { ws } = connect(`${url}/game`);
    await once(ws, 'open');
    const paused = vi.spyOn(WebSocket.prototype, 'pause');
    cleanup.push(() => paused.mockRestore());
    const frame = Buffer.alloc(60_000);
    for (let i = 0; i < 300; i++) ws.send(frame);
    // The bridge must stop reading rather than hold the backlog itself.
    await vi.waitFor(() => expect(paused).toHaveBeenCalled());
    await vi.waitFor(() => expect(received).toBe(300 * frame.length), 5000);
  });
});

describe('limits and addresses', () => {
  it('counts players by the address nginx reports and says why one is refused', async () => {
    const { port } = await gameServer();
    const { url, log } = await start({ ...ports(port), WS_LOGINS_PER_IP_PER_MINUTE: '1' });
    const as = (ip: string): ReturnType<typeof connect> => connect(`${url}/login`, { headers: { 'X-Real-IP': ip } });
    await once(as('203.0.113.5').ws, 'open');
    expect(await as('203.0.113.5').closed).toEqual({ code: 1013, reason: 'too many logins, wait a minute' });
    const other = as('203.0.113.6').ws;
    await once(other, 'open');
    other.send(Buffer.from('x'));
    await once(other, 'message');
    expect(log[0]).toMatch(/^\[[0-9a-f]{8}\] open ip=203\.0\.113\.5 path=\/login$/);
    expect(log[1]).toBe('refused ip=203.0.113.5 path=/login code=1013 reason="too many logins, wait a minute"');
  });

  it('counts every connection while the game server is off, so nobody can flood the proxy then', async () => {
    const { port } = await gameServer();
    await cleanup.pop()!();
    const { url } = await start({ ...ports(port), WS_LOGINS_PER_IP_PER_MINUTE: '1', WS_CONNECTS_PER_IP_PER_MINUTE: '3' });
    for (let i = 0; i < 3; i++) expect((await connect(`${url}/login`).closed).code).toBe(1011);
    expect(await connect(`${url}/login`).closed).toEqual({ code: 1013, reason: 'too many connections, wait a minute' });
  });

  it('counts a login as soon as the game server has seen it, whatever it answers', async () => {
    // Closes without a word, as at a limit of its own.
    const { port, sockets } = await gameServer((s) => s.end());
    const { url } = await start({ ...ports(port), WS_LOGINS_PER_IP_PER_MINUTE: '1' });
    expect((await connect(`${url}/login`).closed).code).toBe(1000);
    expect(sockets).toHaveLength(1);
    expect(await connect(`${url}/login`).closed).toEqual({ code: 1013, reason: 'too many logins, wait a minute' });
  });

  it('refuses a missing or foreign origin when an allowlist is set', async () => {
    const { port, sockets } = await gameServer();
    const { url } = await start({ ...ports(port), WS_ALLOWED_ORIGINS: 'https://game.example' });
    for (const origin of [undefined, 'https://evil.example']) {
      expect(await connect(`${url}/game`, { origin }).closed).toEqual({ code: 1008, reason: 'origin not allowed' });
    }
    await once(connect(`${url}/game`, { origin: 'https://game.example' }).ws, 'open');
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
  });
});

describe('ping path', () => {
  const ask = async (ws: WebSocket, id: number): Promise<unknown> => {
    ws.send(`{"ping":${id}}`);
    return JSON.parse(String((await once(ws, 'message'))[0]));
  };

  it('answers pings without connecting to the game server', async () => {
    const { port, sockets } = await gameServer();
    const { url, log } = await start(ports(port));
    const { ws } = connect(`${url}/ping`);
    await once(ws, 'open');
    expect(await ask(ws, 4)).toEqual({ pong: 4, loop: expect.any(Number) });
    expect(await ask(ws, 5)).toMatchObject({ pong: 5 });
    expect(sockets).toHaveLength(0);
    expect(log).toEqual([]);
  });

  it('closes on anything that is not a ping', async () => {
    const { port } = await gameServer();
    const { url } = await start(ports(port));
    for (const message of ['hello', '{"ping":"x"}', 'null', '1'.repeat(100), Buffer.from('{"ping":1}')]) {
      const { ws, closed } = connect(`${url}/ping`);
      await once(ws, 'open');
      ws.send(message);
      expect(await closed).toEqual({ code: 1008, reason: 'only pings' });
    }
  });

  it('has limits of its own, so measuring takes no place from a player at home', async () => {
    const { port } = await gameServer();
    const { url } = await start({ ...ports(port), WS_MAX_CONNECTIONS_PER_IP: '1', WS_MAX_CONNECTIONS: '1' });
    const pings = connect(`${url}/ping`);
    await once(pings.ws, 'open');
    await once(connect(`${url}/game`).ws, 'open');
    expect((await connect(`${url}/ping`).closed).code).toBe(1013);
    expect((await connect(`${url}/game`).closed).code).toBe(1013);
    pings.ws.close();
    await pings.closed;
    await vi.waitFor(async () => { await once(connect(`${url}/ping`).ws, 'open', { signal: AbortSignal.timeout(200) }); });
  });

  it('checks the origin, hears about a restart and ends when idle', async () => {
    const { port } = await gameServer();
    const strict = await start({ ...ports(port), WS_ALLOWED_ORIGINS: 'https://game.example', WS_IDLE_TIMEOUT_MS: '100' });
    expect(await connect(`${strict.url}/ping`, { origin: 'https://evil.example' }).closed).toEqual({ code: 1008, reason: 'origin not allowed' });
    expect((await connect(`${strict.url}/ping`, { origin: 'https://game.example' }).closed).code).toBe(1001);
    const { url, bridge } = await start(ports(port));
    const { ws, closed } = connect(`${url}/ping`);
    await once(ws, 'open');
    await bridge.shutdown();
    expect((await closed).code).toBe(1012);
  });
});

describe('an answer of the game server', () => {
  it('is timed in the proxy, however late the client tells about it', async () => {
    // Answers "?" after 60 ms, behind three bytes of other traffic.
    const { port } = await gameServer((s) => s.on('data', (d) => {
      if (String(d) === '?') { s.write('abc'); setTimeout(() => s.write('!'), 60); }
    }));
    const { url } = await start(ports(port));
    const { ws } = connect(`${url}/game?probe=1`);
    const texts: Record<string, unknown>[] = [];
    let bytes = 0;
    ws.on('message', (data, isBinary) => {
      if (isBinary) bytes += (data as Buffer).length;
      else texts.push(JSON.parse(String(data)) as Record<string, unknown>);
    });
    await vi.waitFor(() => expect(texts[0]).toMatchObject({ probe: 1, timesAnswers: true }));
    ws.send('{"ask":1}');
    ws.send(Buffer.from('?'));
    await vi.waitFor(() => expect(bytes).toBe(4));
    await new Promise((r) => setTimeout(r, 300)); // A busy TV.
    ws.send('{"answered":1,"at":4}');
    await vi.waitFor(() => expect(texts[1]).toMatchObject({ answer: 1 }));
    expect(texts[1]['ms']).toBeGreaterThanOrEqual(58);
    expect(texts[1]['ms']).toBeLessThan(200);
    ws.send('{"ping":1}');
    await vi.waitFor(() => expect(texts[2]).toMatchObject({ pong: 1, srvN: 1, srvP50: texts[1]['ms'] }));
  });
});
