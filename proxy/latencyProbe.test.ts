import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { AnswerClock } from './answerClock';
import { controlReply, TURNAROUND_MAX_MS, TURNAROUND_WINDOW, TurnaroundTracker, wantsProbe } from './latencyProbe';
import { createProfile76, WALK_REST_MS } from './turnaround76';

const { connect, sockets } = vi.hoisted(() => ({
  connect: vi.fn(),
  sockets: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('node:http', () => ({ createServer: () => ({ listen: vi.fn() }) }));
vi.mock('node:net', async (original) => ({ ...await original<typeof import('node:net')>(), createConnection: connect }));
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

const framed = (...body: number[]): Buffer => Buffer.from([body.length & 0xff, body.length >> 8, ...body]);

const LOGIN = framed(0x0a, 2, 0, 0xf8, 0x02, 0);
const WALK = framed(0x65);
const TURN = framed(0x6f);
const PONG = framed(0x1e);
const SAY = framed(0x96, 1, 2, 0, 0x68, 0x69);
const LOOK = framed(0x8c, 0, 0, 0, 0, 7, 0, 0, 1);
/** Own step north: creature move, then the revealed map row. */
const OWN_STEP = framed(0x6d, 1, 0, 1, 0, 7, 1, 1, 0, 0, 0, 7, 0x65, 0, 0);
/** Someone else's step: the same move with no map behind it. */
const OTHER_STEP = framed(0x6d, 1, 0, 1, 0, 7, 1, 1, 0, 0, 0, 7);
const CANCEL = framed(0xb5, 0);
const REFUSED = framed(0xb4, 0x17, 2, 0, 0x6e, 0x6f, 0xb5, 2);
const DESCRIPTION = framed(0xb4, 0x16, 2, 0, 0x68, 0x69);
const EFFECT = framed(0x83, 1, 0, 1, 0, 7, 3);

type Event = [at: number, from: 'client' | 'server', bytes: Buffer];

function replay(events: Event[], tracker = new TurnaroundTracker(createProfile76())): TurnaroundTracker {
  tracker.sent(LOGIN, -10_000);
  for (const [at, from, bytes] of events) {
    if (from === 'client') tracker.sent(bytes, at);
    else tracker.received(bytes, at);
  }
  return tracker;
}

/** The pairing this replaced: any client packet with the server's next bytes. */
function oldSamples(events: Event[]): number[] {
  const samples: number[] = [];
  let at: number | null = null;
  for (const [now, from] of events) {
    if (from === 'client') at ??= now;
    else if (at !== null) {
      if (now - at <= TURNAROUND_MAX_MS) samples.push(now - at);
      at = null;
    }
  }
  return samples;
}

describe('TurnaroundTracker with the 7.6 profile', () => {
  it('times only answered requests where the old pairing counted unrelated pushes', () => {
    const session: Event[] = [
      [0, 'client', PONG], [500, 'server', EFFECT],
      [1000, 'client', TURN], [1700, 'server', OTHER_STEP],
      [3000, 'client', SAY], [3900, 'server', EFFECT],
      [6000, 'client', WALK], [6003, 'server', OWN_STEP],
      [9000, 'client', LOOK], [9100, 'server', EFFECT], [9104, 'server', DESCRIPTION],
    ];
    expect(oldSamples(session)).toEqual([500, 700, 900, 3, 100]);
    expect(replay(session).stats()).toEqual({ n: 2, p50: 3, p90: 104 });
  });

  it('accepts a cancelled walk, with or without its reason text', () => {
    const t = replay([
      [0, 'client', WALK], [4, 'server', CANCEL],
      [5000, 'client', WALK], [5006, 'server', REFUSED],
    ]);
    expect(t.stats()).toEqual({ n: 2, p50: 4, p90: 6 });
  });

  it('does not time a walk the server may be holding back', () => {
    // A second step sent mid-glide is answered when the first one ends.
    expect(replay([[0, 'client', WALK], [3, 'server', OWN_STEP], [50, 'client', WALK], [450, 'server', OWN_STEP]]).stats().n).toBe(1);
    // Server-driven walking (autowalk, chase) is not rest either.
    expect(replay([[0, 'server', OWN_STEP], [WALK_REST_MS - 1, 'client', WALK], [WALK_REST_MS + 300, 'server', OWN_STEP]]).stats().n).toBe(0);
    // Two walks before any reply: the reply could be either's.
    expect(replay([[0, 'client', WALK], [10, 'client', WALK], [20, 'server', OWN_STEP]]).stats().n).toBe(0);
  });

  it('reassembles split and joined server frames', () => {
    const joined = Buffer.concat([EFFECT, CANCEL]);
    const t = replay([[0, 'client', WALK], [2, 'server', joined.subarray(0, 3)], [8, 'server', joined.subarray(3)]]);
    expect(t.stats()).toEqual({ n: 1, p50: 8, p90: 8 });
  });

  it('measures nothing on a session it cannot read', () => {
    const t = new TurnaroundTracker(createProfile76());
    t.sent(framed(0x9a, 0x11, 0x22, 0x33, 0x0a), 0); // checksummed first packet
    t.sent(WALK, 10);
    t.received(CANCEL, 12);
    expect(t.stats().n).toBe(0);
  });

  it('drops late replies and keeps a bounded window', () => {
    const t = replay([[0, 'client', LOOK], [TURNAROUND_MAX_MS + 1, 'server', DESCRIPTION]]);
    expect(t.stats().n).toBe(0);
    for (let i = 1; i <= TURNAROUND_WINDOW + 10; i++) {
      t.sent(LOOK, i * 5000);
      t.received(DESCRIPTION, i * 5000 + (i <= 10 ? 500 : 7));
    }
    expect(t.stats()).toEqual({ n: TURNAROUND_WINDOW, p50: 7, p90: 7 });
  });
});

describe('controlReply', () => {
  it('answers a ping with its id and the turnaround stats', () => {
    const t = replay([[0, 'client', WALK], [12, 'server', CANCEL]]);
    expect(JSON.parse(controlReply('{"ping":7}', t, new AnswerClock())!)).toEqual({ pong: 7, srvN: 1, srvP50: 12, srvP90: 12 });
  });

  it('ignores anything else', () => {
    const t = new TurnaroundTracker(createProfile76());
    for (const text of ['ping', '{}', '{"ping":"x"}', '{"ping":1.5}', '{"ask":1}', '{"answered":1,"at":5}', 'null', `{"ping":1,"pad":"${'x'.repeat(80)}"}`]) {
      expect(controlReply(text, t, new AnswerClock())).toBeNull();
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

    ws.emit('message', LOGIN, true);
    ws.emit('message', WALK, true);
    expect(tcp.write.mock.calls).toEqual([[LOGIN], [WALK]]);
    tcp.emit('data', CANCEL);

    ws.emit('message', Buffer.from('{"ping":3}'), false);
    expect(tcp.write).toHaveBeenCalledTimes(2);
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
