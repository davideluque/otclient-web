import { describe, expect, it } from 'vitest';
import { createLatencyWindow, formatLatency, LONG_FRAME_MS, summarizeLatency } from '../lib/playtest/latency';
// @ts-expect-error -- plain .mjs script without types
import { summarize } from '../../scripts/playtest-report.mjs';

describe('createLatencyWindow', () => {
  it('summarizes one window and resets', () => {
    const w = createLatencyWindow();
    expect(w.take(10_000)).toBeNull();
    w.proxy({ rttMs: 8, serverP50: 3, serverP90: 9, serverN: 12, connectMs: 1 });
    w.rtt(12);
    w.proxy({ rttMs: null, serverP50: 4, serverP90: 10, serverN: 14, connectMs: 1 });
    for (const ms of [40, 50, 60]) w.step(ms);
    for (let i = 0; i < 9; i++) w.frame(16);
    w.frame(LONG_FRAME_MS + 10);
    expect(w.take(1000)).toEqual({
      rttN: 2, rttP50: 8, rttP90: 12,
      srvN: 14, srvP50: 4, srvP90: 10, connectMs: 1,
      stepN: 3, stepP50: 50, stepP90: 60, stepJitter: 6.7,
      fps: 10, frameP50: 16, frameP90: 16, longFrames: 1,
    });
    expect(w.take(1000)).toBeNull();
  });
});

describe('summarizeLatency', () => {
  const win = (o: Record<string, number>): Record<string, number> => o;

  it('names the network when the TV ↔ proxy hop dominates', () => {
    const b = summarizeLatency([
      win({ rttN: 2, rttP50: 80, rttP90: 140, srvN: 10, srvP50: 3, srvP90: 8, connectMs: 1, stepN: 4, stepP50: 95, stepP90: 160, stepJitter: 30, frameP50: 16.7, frameP90: 18, longFrames: 0 }),
      win({ rttN: 2, rttP50: 70, rttP90: 120, srvN: 12, srvP50: 4, srvP90: 9, connectMs: 1, frameP50: 16.7, frameP90: 20, longFrames: 2 }),
    ]);
    expect(b.rows.map((r) => [r.hop, r.p50, r.p90, r.n])).toEqual([
      ['TV ↔ proxy RTT', 70, 120, 4],
      ['proxy ↔ server', 4, 8, 12],
      ['step confirm', 95, 160, 4],
      ['frame time', 16.7, 18, 2],
    ]);
    expect(b.verdict).toBe('biggest contributor: TV ↔ proxy network (Wi-Fi / host) ~70 ms');
  });

  it('blames rendering when frames are slow and the network is quick', () => {
    const b = summarizeLatency([win({ rttN: 2, rttP50: 5, rttP90: 7, srvN: 3, srvP50: 2, srvP90: 3, stepN: 2, stepP50: 20, stepP90: 25, frameP50: 33, frameP90: 70, longFrames: 40 })]);
    expect(b.verdict).toMatch(/^biggest contributor: device frame time \(rendering\) ~53 ms$/);
  });

  it('does not let a thin or implausible server figure win', () => {
    const base = { rttN: 2, rttP50: 6, rttP90: 30, stepN: 4, stepP50: 44, stepP90: 107 };
    const thin = summarizeLatency([win({ ...base, srvN: 2, srvP50: 30, srvP90: 40 })]);
    expect(thin.rows[1]).toMatchObject({ p50: null, n: 2, note: 'too few answered requests (under 5)' });
    const inflated = summarizeLatency([win({ ...base, srvN: 24, srvP50: 307, srvP90: 644 })]);
    expect(inflated.rows[1].note).toBe('exceeds step confirm: not counted');
    for (const b of [thin, inflated]) {
      expect(b.verdict).toBe('biggest contributor: server turnaround + walk scheduling / client tick (step minus rtt) ~38 ms');
    }
  });

  it('says when the proxy never answered the probe', () => {
    const b = summarizeLatency([win({ stepN: 3, stepP50: 120, stepP90: 200, frameP50: 16.7, frameP90: 17 })]);
    expect(b.rows[0].p50).toBeNull();
    expect(b.verdict).toMatch(/no proxy probe answers/);
    expect(summarizeLatency([]).verdict).toMatch(/^no latency samples/);
  });

  it('formats a table with a verdict line', () => {
    const lines = formatLatency(summarizeLatency([win({ rttN: 1, rttP50: 9, rttP90: 9 })]));
    expect(lines[0]).toMatch(/^hop\s+p50 ms p90 ms\s+n {2}note$/);
    expect(lines[1]).toMatch(/^TV ↔ proxy RTT\s+9\s+9\s+1 {2}Wi-Fi/);
    expect(lines[2]).toMatch(/^proxy ↔ server\s+-\s+-\s+0/);
    expect(lines.at(-1)).toMatch(/^biggest contributor/);
  });
});

describe('playtest:report', () => {
  it('prints the latency block for a session that recorded windows', () => {
    const base = { session: 'abc', received: 1, t: 1, check: 'latency', kind: 'window' };
    const text: string = summarize([
      { session: 'abc', received: 1, t: 1, check: 'session', kind: 'start', data: { tv: true } },
      { ...base, data: { rttN: 2, rttP50: 9, rttP90: 21, srvN: 5, srvP50: 4, srvP90: 11, stepN: 3, stepP50: 52, stepP90: 95 } },
    ]);
    expect(text).toContain("[latency] Where a step's delay goes (1 × 10 s windows");
    expect(text).toMatch(/step confirm\s+52\s+95/);
    expect(text).toContain('biggest contributor: server walk scheduling');
  });
});
