import { afterEach, expect, it, vi } from 'vitest';

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock('node:http', () => ({ createServer: () => ({ listen }) }));
vi.mock('ws', () => ({ WebSocket: { OPEN: 1 }, WebSocketServer: class { on() {} } }));

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); listen.mockClear(); });

it('binds only to WS_HOST when it is set', async () => {
  vi.stubEnv('WS_HOST', '127.0.0.1');
  vi.stubEnv('WS_PORT', '18091');
  await import('./server');
  expect(listen).toHaveBeenCalledExactlyOnceWith(18091, '127.0.0.1', expect.any(Function));
});

it('keeps listening on all interfaces by default', async () => {
  vi.stubEnv('WS_HOST', '');
  vi.stubEnv('WS_PORT', '18092');
  await import('./server');
  expect(listen).toHaveBeenCalledExactlyOnceWith(18092, undefined, expect.any(Function));
});
