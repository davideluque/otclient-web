import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLagMeter, type LagReport } from '../lib/net/common/lagMeter';
import { createLagWatch } from '../lib/net/common/lagWatch';

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  readonly url: string;
  constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
  send(text: string): void { this.sent.push(text); }
  close(): void { this.onclose?.({ code: 1005 }); }
  pong(loop = 0): void { this.onmessage?.({ data: JSON.stringify({ pong: (JSON.parse(this.sent.at(-1)!) as { ping: number }).ping, loop }) }); }
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** `delay()` is how long the page takes to return a message. */
function start(delay: () => number) {
  const reports: LagReport[] = [];
  const meter = createLagMeter('ws://proxy/ping', {
    bounce: () => { setTimeout(() => meter.bounced(), delay()); },
    report: (r) => reports.push(r),
  });
  return { reports, socket: () => FakeSocket.all.at(-1)! };
}

describe('lag meter', () => {
  it('times the proxy and the page apart', () => {
    let delay = 2;
    const { reports, socket } = start(() => delay);
    socket().onopen!();
    vi.advanceTimersByTime(7);
    socket().pong(12);
    vi.advanceTimersByTime(500);
    delay = 80; // One long frame.
    vi.advanceTimersByTime(30);
    delay = 2;
    vi.advanceTimersByTime(463);
    expect(reports).toEqual([{ rttMs: 7, proxyBusyMs: 12, busyMs: 2, busyWorstMs: 80 }]);
    expect(socket().sent).toEqual(['{"ping":1}', '{"ping":2}']);
  });

  it('waits for a slow answer instead of asking again', () => {
    const { reports, socket } = start(() => 1);
    socket().onopen!();
    vi.advanceTimersByTime(2400);
    expect(socket().sent).toHaveLength(1);
    socket().pong();
    vi.advanceTimersByTime(600);
    expect(reports.map((r) => r.rttMs)).toEqual([null, null, 2400]);
  });

  it('reports nothing for a page that does not answer, and drops a wait in which the device slept', () => {
    let delay = 60_000;
    const { reports } = start(() => delay);
    vi.advanceTimersByTime(1000);
    expect(reports[0]).toMatchObject({ busyMs: null, busyWorstMs: null });
    delay = 1;
    vi.advanceTimersByTime(61_000);
    expect(reports.at(-1)).toMatchObject({ busyMs: 1, busyWorstMs: 1 });
    expect(Math.max(...reports.map((r) => r.busyWorstMs ?? 0))).toBe(1);
  });

  it('comes back after a proxy restart, more slowly before the first answer, and never where the path is unknown', () => {
    const { socket } = start(() => 1);
    socket().onopen!(); socket().pong(); socket().onclose!({ code: 1012 });
    vi.advanceTimersByTime(5000);
    expect(FakeSocket.all).toHaveLength(2);

    FakeSocket.all = [];
    start(() => 1);
    socket().onclose!({ code: 1013 });
    vi.advanceTimersByTime(59_000);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);

    socket().onclose!({ code: 1008 });
    vi.advanceTimersByTime(600_000);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe('lag watch', () => {
  it('returns every message at once, and says when the game socket has to time the proxy', () => {
    const sent: unknown[] = [];
    const worker = { postMessage: (m: unknown) => sent.push(m), terminate: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null };
    const report = (rttMs: number | null): LagReport => ({ rttMs, proxyBusyMs: null, busyMs: 1, busyWorstMs: 1 });
    const onReport = vi.fn();
    const watch = createLagWatch(() => worker as unknown as Worker, 'wss://host/ws', onReport)!;
    expect(sent).toEqual(['wss://host/ws/ping']);
    worker.onmessage!({ data: null });
    expect(sent).toHaveLength(2);
    worker.onmessage!({ data: report(null) });
    expect(watch.timesProxy).toBe(false);
    worker.onmessage!({ data: report(4) });
    expect(watch.timesProxy).toBe(true);
    for (let i = 0; i < 5; i++) worker.onmessage!({ data: report(null) });
    expect(watch.timesProxy).toBe(false);
    expect(onReport).toHaveBeenCalledTimes(7);
    watch.destroy();
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('is absent where the browser gives no worker', () => {
    expect(createLagWatch(() => { throw new Error('no'); }, 'ws://x', () => {})).toBeNull();
  });
});
