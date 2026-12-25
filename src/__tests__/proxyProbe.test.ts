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
    expect(samples).toEqual([{ rttMs: 15, serverP50: 4, serverP90: 12, serverN: 8, connectMs: 2, serverAnswers: false }]);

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
    const sample = { rttMs: 10, serverP50: 0, serverP90: 0, serverN: 0, connectMs: 23, serverAnswers: false };
    expect(serverPart(sample)).toBe(23);
    expect(serverPart({ ...sample, serverN: 3, serverP50: 31 })).toBe(31);
  });

  describe('where the game server answers pings itself', () => {
    const S = 1000;
    function setup(hello = '{"probe":1,"connectMs":1,"timesAnswers":true}') {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
      const state = { shown: true };
      const wire: string[] = [];
      const answers: number[] = [];
      const samples: ProxyLatencySample[] = [];
      const probe = createProxyProbe({ onSample: (s) => samples.push(s), onServerPing: (ms) => answers.push(ms), enabled: () => state.shown });
      probe.attach((text) => { if (!text.includes('"ping"')) wire.push(text); return true; }, () => { wire.push('ASK'); return true; });
      probe.receive(hello);
      const pong = (id: number) => { probe.receive(`{"pong":${id},"srvN":0}`); return samples.at(-1)!.serverAnswers; };
      return { probe, wire, answers, state, pong };
    }

    it('asks a second after the server\'s own ping, once for each, and tells the proxy where the answer ended', () => {
      const { probe, wire, answers } = setup();
      vi.advanceTimersByTime(4 * S);
      expect(wire).toEqual([]);
      probe.heardPing(100);
      vi.advanceTimersByTime(0.9 * S);
      expect(wire).toEqual([]);
      vi.advanceTimersByTime(0.1 * S);
      expect(wire).toEqual(['{"ask":1}', 'ASK']);
      probe.heardPing(240);
      expect(wire.at(-1)).toBe('{"answered":1,"at":240}');
      probe.receive('{"answer":1,"ms":37.5}');
      expect(answers).toEqual([37.5]);
      vi.advanceTimersByTime(3 * S);
      expect(wire).toHaveLength(3);
      probe.heardPing(300);
      vi.advanceTimersByTime(S);
      expect(wire.slice(3)).toEqual(['{"ask":2}', 'ASK']);
    });

    it('never takes a ping of the server for an answer that did not come', () => {
      const { probe, wire } = setup();
      probe.heardPing(1);
      vi.advanceTimersByTime(4 * S); // Asked after one second, given up after three more.
      probe.heardPing(2); probe.heardPing(3); // The late answer and the server's ping, in either order.
      vi.advanceTimersByTime(4 * S);
      expect(wire).toEqual(['{"ask":1}', 'ASK']);
      probe.heardPing(4);
      vi.advanceTimersByTime(S);
      expect(wire.slice(2)).toEqual(['{"ask":2}', 'ASK']);
    });

    it('waits again when a held up ping follows', () => {
      const { probe, wire } = setup();
      probe.heardPing(1);
      vi.advanceTimersByTime(0.8 * S);
      probe.heardPing(2);
      vi.advanceTimersByTime(0.8 * S);
      expect(wire).toEqual([]);
    });

    it('asks nothing while no readout shows, and at once when one opens at a good moment', () => {
      const { probe, wire, state } = setup();
      state.shown = false;
      probe.heardPing(1);
      vi.advanceTimersByTime(1.5 * S);
      expect(wire).toEqual([]);
      state.shown = true;
      probe.sampleNow(); probe.sampleNow();
      expect(wire).toEqual(['{"ask":1}', 'ASK']);
      probe.heardPing(2);
      probe.heardPing(3);
      state.shown = false;
      vi.advanceTimersByTime(4 * S);
      state.shown = true;
      probe.sampleNow(); // The server's next ping is close.
      expect(wire).toHaveLength(3);
    });

    it('lets the estimate stand in only when no answer comes', () => {
      const { probe, pong } = setup();
      expect(pong(1)).toBe(true);
      vi.advanceTimersByTime(15 * S);
      expect(pong(4)).toBe(false);
      probe.receive('{"answer":1,"ms":30}');
      vi.advanceTimersByTime(5 * S);
      expect(pong(5)).toBe(true);
      vi.advanceTimersByTime(10 * S); // The readout has forgotten that answer by now.
      expect(pong(7)).toBe(false);
    });

    it('stays with the estimate on an older proxy', () => {
      const { probe, wire, pong } = setup('{"probe":1,"connectMs":1}');
      probe.heardPing(1);
      vi.advanceTimersByTime(2 * S);
      expect(wire).toEqual([]);
      expect(pong(1)).toBe(false);
    });
  });
});
