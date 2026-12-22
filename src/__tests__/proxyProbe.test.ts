import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProxyProbe, type ProxyLatencySample } from '../lib/net/common/proxyProbe';

afterEach(() => vi.useRealTimers());

describe('createProxyProbe', () => {
  it('stays silent until the proxy says hello, then pings on an interval', () => {
    vi.useFakeTimers();
    let t = 0;
    const samples: ProxyLatencySample[] = [];
    const sent: string[] = [];
    const probe = createProxyProbe({ onSample: (s) => samples.push(s), intervalMs: 5000, now: () => t });
    probe.attach((text) => { sent.push(text); return true; });
    vi.advanceTimersByTime(20_000);
    expect(sent).toEqual([]); // an older proxy never says hello

    probe.receive('{"probe":1,"connectMs":2}');
    expect(sent).toEqual(['{"ping":1}']);
    t = 15;
    probe.receive('{"pong":1,"srvN":8,"srvP50":4,"srvP90":12}');
    expect(samples).toEqual([{ rttMs: 15, serverP50: 4, serverP90: 12, serverN: 8, connectMs: 2 }]);

    vi.advanceTimersByTime(5000);
    expect(sent.at(-1)).toBe('{"ping":2}');
    probe.receive('{"pong":1}'); // stale id: ignored
    probe.receive('not json');
    expect(samples).toHaveLength(1);

    probe.detach();
    vi.advanceTimersByTime(20_000);
    expect(sent).toHaveLength(2);
  });

  it('does not record a ping the socket refused', () => {
    vi.useFakeTimers();
    const samples: ProxyLatencySample[] = [];
    const probe = createProxyProbe({ onSample: (s) => samples.push(s) });
    probe.attach(() => false);
    probe.receive('{"probe":1}');
    probe.receive('{"pong":1}');
    expect(samples).toEqual([]);
    probe.destroy();
  });
});
