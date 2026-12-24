import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProxyProbe, type ProxyLatencySample, serverPart } from '../lib/net/common/proxyProbe';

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

  it('samples on demand only once the proxy has said hello', () => {
    vi.useFakeTimers();
    let t = 0;
    const samples: ProxyLatencySample[] = [];
    const sent: string[] = [];
    const probe = createProxyProbe({ onSample: (s) => samples.push(s), intervalMs: 5000, now: () => t });
    probe.sampleNow(); // not attached
    probe.attach((text) => { sent.push(text); return true; });
    probe.sampleNow(); // attached, but an older proxy never says hello
    expect(sent).toEqual([]);

    probe.receive('{"probe":1,"connectMs":3}');
    t = 10;
    probe.receive('{"pong":1,"srvN":0,"srvP50":0,"srvP90":0}');
    // A listener arriving now gets a fresh sample without waiting 5 s.
    probe.sampleNow();
    expect(sent).toEqual(['{"ping":1}', '{"ping":2}']);
    t = 17;
    probe.receive('{"pong":2,"srvN":1,"srvP50":5,"srvP90":5}');
    expect(samples.map((s) => s.rttMs)).toEqual([10, 7]);

    probe.detach();
    probe.sampleNow();
    expect(sent).toHaveLength(2);
  });

  it('asks nothing while no readout shows', () => {
    vi.useFakeTimers();
    let shown = false;
    const sent: string[] = [];
    const probe = createProxyProbe({ onSample: () => {}, enabled: () => shown });
    probe.attach((text) => { sent.push(text); return true; });
    probe.receive('{"probe":1}');
    vi.advanceTimersByTime(20000);
    expect(sent).toEqual([]);
    shown = true;
    probe.sampleNow();
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(2);
    probe.destroy();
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

  it('counts the game server\'s part of the way also where the proxy cannot read the protocol (8.60)', () => {
    const sample = { rttMs: 10, serverP50: 0, serverP90: 0, serverN: 0, connectMs: 23 };
    expect(serverPart(sample)).toBe(23);
    expect(serverPart({ ...sample, serverN: 3, serverP50: 31 })).toBe(31);
  });
});
