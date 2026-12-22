import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { controlReply, TURNAROUND_MAX_MS, TURNAROUND_WINDOW, TurnaroundTracker, wantsProbe } from './latencyProbe';

const { connect, sockets } = vi.hoisted(() => ({
  connect: vi.fn(),
  sockets: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('node:http', () => ({ createServer: () => ({ listen: vi.fn() }) }));
vi.mock('node:net', () => ({ createConnection: connect }));
vi.mock('ws', () => ({
  WebSocket: { OPEN: 1 },
  WebSocketServer: class {
    on(event: string, fn: (...args: unknown[]) => void) { sockets.set(event, fn); }
  },
}));

describe('wantsProbe', () => {
  it('opts in only with probe=1 in the query', () => {
    expect(wantsProbe('/game?probe=1')).toBe(true);
    expect(wantsProbe('/game?x=2&probe=1')).toBe(true);
    expect(wantsProbe('/game')).toBe(false);
    expect(wantsProbe('/game?probe=0')).toBe(false);
    expect(wantsProbe(undefined)).toBe(false);
  });
});

describe('TurnaroundTracker', () => {
  it('pairs the first unanswered client packet with the next server bytes', () => {
    const t = new TurnaroundTracker();
    t.received(5); // server push with nothing outstanding: ignored
    t.sent(10);
    t.sent(12); // still waiting on the first
    t.received(40);
    t.received(45); // nothing outstanding
    t.sent(100);
    t.received(120);
    expect(t.stats()).toEqual({ n: 2, p50: 20, p90: 30 });
  });

  it('drops pairings too long to be a turnaround and keeps a bounded window', () => {
    const t = new TurnaroundTracker();
    t.sent(0);
    t.received(TURNAROUND_MAX_MS + 1);
    expect(t.stats().n).toBe(0);
    for (let i = 0; i < TURNAROUND_WINDOW + 10; i++) {
      t.sent(i * 100);
      t.received(i * 100 + (i < 10 ? 500 : 7));
    }
    expect(t.stats()).toEqual({ n: TURNAROUND_WINDOW, p50: 7, p90: 7 });
  });
});

describe('controlReply', () => {
  it('answers a ping with its id and the turnaround stats', () => {
    const t = new TurnaroundTracker();
    t.sent(0);
    t.received(12);
    expect(JSON.parse(controlReply('{"ping":7}', t)!)).toEqual({ pong: 7, srvN: 1, srvP50: 12, srvP90: 12 });
  });

  it('ignores anything else', () => {
    const t = new TurnaroundTracker();
    for (const text of ['ping', '{}', '{"ping":"x"}', '{"ping":1.5}', 'null', `{"ping":1,"pad":"${'x'.repeat(80)}"}`]) {
      expect(controlReply(text, t)).toBeNull();
    }
  });
});

describe('proxy game socket', () => {
  type Ws = EventEmitter & { send: ReturnType<typeof vi.fn>; readyState: number; close: ReturnType<typeof vi.fn> };
  type Tcp = EventEmitter & { write: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn>; writable: boolean };
  const open = async (url: string): Promise<{ ws: Ws; tcp: Tcp }> => {
    vi.stubEnv('WS_ALLOWED_ORIGINS', '');
    await import('./server');
    const ws = Object.assign(new EventEmitter(), { send: vi.fn(), readyState: 1, close: vi.fn() });
    const tcp = Object.assign(new EventEmitter(), { write: vi.fn(), destroy: vi.fn(), writable: true });
    connect.mockReturnValue(tcp);
    sockets.get('connection')!(ws, { url, headers: {} });
    return { ws, tcp };
  };

  it('answers probe pings itself and forwards only binary game frames', async () => {
    const { ws, tcp } = await open('/game?probe=1');
    tcp.emit('connect');
    expect(JSON.parse(ws.send.mock.calls[0][0])).toMatchObject({ probe: 1 });
    expect(connect).toHaveBeenLastCalledWith(expect.objectContaining({ port: expect.any(Number) }));

    const game = Buffer.from([1, 0, 0x65]);
    ws.emit('message', game, true);
    expect(tcp.write).toHaveBeenCalledExactlyOnceWith(game);
    tcp.emit('data', Buffer.from([1, 0, 0x64]));

    ws.emit('message', Buffer.from('{"ping":3}'), false);
    expect(tcp.write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(ws.send.mock.calls.at(-1)![0])).toMatchObject({ pong: 3, srvN: 1 });
    ws.emit('close');
  });

  it('never forwards text frames and stays silent without the opt-in', async () => {
    const { ws, tcp } = await open('/game');
    tcp.emit('connect');
    ws.emit('message', Buffer.from('{"ping":1}'), false);
    expect(tcp.write).not.toHaveBeenCalled();
    expect(ws.send).not.toHaveBeenCalled();
    ws.emit('close');
  });
});
