import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';

const { connect, listen, createServer, sockets } = vi.hoisted(() => ({
  connect: vi.fn(),
  listen: vi.fn(),
  createServer: vi.fn(),
  sockets: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('node:http', () => ({ createServer: () => ({ listen }) }));
vi.mock('node:net', async (original) => ({
  ...await original<typeof import('node:net')>(),
  createConnection: connect,
  createServer,
}));
vi.mock('ws', () => ({
  WebSocket: { OPEN: 1 },
  WebSocketServer: class {
    on(event: string, fn: (...args: unknown[]) => void) { sockets.set(event, fn); }
  },
}));

afterEach(() => vi.unstubAllEnvs());

it('opens both OT connections with small writes sent immediately', async () => {
  vi.stubEnv('WS_ALLOWED_ORIGINS', '');
  vi.stubEnv('OT_LOGIN_PORT', '11001');
  vi.stubEnv('OT_GAME_PORT', '11002');
  await import('./server');
  for (const [path, port] of [['/login', 11001], ['/game', 11002]] as const) {
    const ws = new EventEmitter();
    const tcp = Object.assign(new EventEmitter(), { destroy: vi.fn() });
    connect.mockReturnValue(tcp);
    connect.mockClear();
    sockets.get('connection')!(ws, { url: path, headers: {} });
    ws.emit('close');
    expect(connect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ noDelay: true, port }));
  }
});

it('accepts both mock login and game sockets with the same TCP setting', async () => {
  createServer.mockReturnValue({ listen });
  await import('./mockOtServer');
  expect(createServer).toHaveBeenCalledTimes(2);
  for (const [options] of createServer.mock.calls) expect(options).toMatchObject({ noDelay: true });
});
