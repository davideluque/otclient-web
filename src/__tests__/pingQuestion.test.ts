import { once } from 'node:events';
import * as net from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { GameClient } from '../lib/net/common/GameClient';
import { createProxyProbe } from '../lib/net/common/proxyProbe';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { createBridge } from '../../proxy/bridge';
import { readConfig } from '../../proxy/config';

// The real client half and the real proxy, with a game server behind a slow
// line. 7.6 framing stands in for any protocol: the proxy reads none of it here.
const PING = Buffer.from([1, 0, 0x1e]);
const LINE_MS = 80;
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

it('measures the line behind the proxy with the ping that the game server answers', async () => {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    const later = (data: Buffer): unknown => setTimeout(() => socket.write(data), LINE_MS);
    let greeted = false;
    socket.on('data', (data) => {
      if (!greeted) later(PING); // The first answer to the login: the server's own ping.
      greeted = true;
      if (data.includes(0x1d)) later(PING);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => server.close());
  const port = String((server.address() as net.AddressInfo).port);
  const bridge = createBridge(readConfig({ OT_LOGIN_PORT: port, OT_GAME_PORT: port }), () => {}, () => {});
  bridge.server.listen(0, '127.0.0.1');
  await once(bridge.server, 'listening');
  cleanup.push(() => bridge.shutdown());

  const answers: number[] = [];
  const probe = createProxyProbe({ onSample: () => {}, onServerPing: (ms) => answers.push(ms) });
  const proxyPort = (bridge.server.address() as net.AddressInfo).port;
  const client = new GameClient(`ws://127.0.0.1:${proxyPort}`, {}, new GameProtocol({ pingRequest: 0x1d }));
  cleanup.push(() => { probe.destroy(); client.disconnect(); });
  client.setProxyProbe(probe);
  // @ts-expect-error a number, or the login packet cannot be built
  client.account = '1';
  await client.selectCharacter({ name: 'Trinity', worldName: 'Test', worldIp: '127.0.0.1', worldPort: 7172 });

  await vi.waitFor(() => expect(answers).toHaveLength(1), 4000);
  expect(answers[0]).toBeGreaterThanOrEqual(LINE_MS - 2);
  expect(answers[0]).toBeLessThan(LINE_MS + 100);
});
