/**
 * Latency breakdown for metrics playtests (?playtest=1&metrics=1): which
 * hop costs the time between pressing a direction and the server
 * confirming the step.
 *
 *   rtt   TV ↔ proxy round trip over the game WebSocket (Wi-Fi, proxy host)
 *   srv   proxy ↔ OT server turnaround, as the proxy times it
 *   step  walk sent from rest → server confirmation seen (rtt + srv + server
 *         walk scheduling + one client tick)
 *   frame the device's frame time (rendering, GC, compositor)
 *
 * session.ts feeds a window and records one 'latency'/'window' event every
 * LATENCY_WINDOW_MS; scripts/playtest-report.mjs prints summarizeLatency.
 * No runtime imports: the report script loads this file directly in Node.
 */

export const LATENCY_WINDOW_MS = 10_000;
/** A frame this long drops at least two vsyncs at 60 Hz. */
export const LONG_FRAME_MS = 50;
/** One vsync at 60 Hz: frame time below this costs nothing extra. */
const VSYNC_MS = 1000 / 60;
/** Fewer answered requests than this say nothing about the server's turnaround. */
export const MIN_SERVER_SAMPLES = 5;

type Data = Record<string, number | boolean | string>;

function pct(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
const r1 = (n: number): number => Math.round(n * 10) / 10;

/** `rttMs` null: the way to the proxy is timed elsewhere, see `rtt`. */
export interface ProxySample { rttMs: number | null; serverP50: number; serverP90: number; serverN: number; connectMs: number }

export interface LatencyWindow {
  proxy(s: ProxySample): void;
  /** Client → proxy → client, timed by the lag worker. */
  rtt(ms: number): void;
  /** Walk sent from rest → confirmed. */
  step(ms: number): void;
  frame(ms: number): void;
  /** The window's event data, or null when nothing was measured; resets the window. */
  take(windowMs: number): Data | null;
}

export function createLatencyWindow(): LatencyWindow {
  let rtt: number[] = [];
  let steps: number[] = [];
  let frames: number[] = [];
  let server: ProxySample | null = null;
  return {
    proxy(s) { if (s.rttMs !== null) rtt.push(s.rttMs); server = s; },
    rtt(ms) { rtt.push(ms); },
    step(ms) { steps.push(ms); },
    frame(ms) { frames.push(ms); },
    take(windowMs) {
      if (!rtt.length && !steps.length && !frames.length) return null;
      const data: Data = {};
      if (rtt.length) Object.assign(data, { rttN: rtt.length, rttP50: r1(pct(rtt, 50)), rttP90: r1(pct(rtt, 90)) });
      if (server) {
        Object.assign(data, { srvN: server.serverN, srvP50: server.serverP50, srvP90: server.serverP90, connectMs: server.connectMs });
      }
      if (steps.length) {
        const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
        Object.assign(data, {
          stepN: steps.length, stepP50: r1(pct(steps, 50)), stepP90: r1(pct(steps, 90)),
          stepJitter: r1(steps.reduce((a, b) => a + Math.abs(b - mean), 0) / steps.length),
        });
      }
      if (frames.length) {
        Object.assign(data, {
          fps: Math.round((frames.length * 1000) / windowMs),
          frameP50: r1(pct(frames, 50)), frameP90: r1(pct(frames, 90)),
          longFrames: frames.filter((f) => f >= LONG_FRAME_MS).length,
        });
      }
      rtt = []; steps = []; frames = []; server = null;
      return data;
    },
  };
}

export interface LatencyBreakdown {
  rows: Array<{ hop: string; p50: number | null; p90: number | null; n: number; note: string }>;
  verdict: string;
}

/**
 * Across a session's windows: medians of the windows' medians (each
 * weighted by its sample count) and the median of their p90s.
 */
export function summarizeLatency(windows: readonly Data[]): LatencyBreakdown {
  const num = (d: Data, k: string): number | null => (typeof d[k] === 'number' ? d[k] as number : null);
  const agg = (nKey: string | null, p50Key: string, p90Key: string): { p50: number | null; p90: number | null; n: number } => {
    const ws = windows.filter((d) => num(d, p50Key) !== null && (nKey === null || (num(d, nKey) ?? 0) > 0));
    if (!ws.length) return { p50: null, p90: null, n: 0 };
    const weighted = ws.flatMap((d) => Array<number>(Math.max(1, Math.min(50, nKey ? num(d, nKey) ?? 1 : 1))).fill(num(d, p50Key)!));
    return {
      p50: r1(pct(weighted, 50)),
      p90: r1(pct(ws.map((d) => num(d, p90Key)!), 50)),
      n: ws.reduce((a, d) => a + (nKey ? num(d, nKey) ?? 0 : 1), 0),
    };
  };
  const rtt = agg('rttN', 'rttP50', 'rttP90');
  // srvN is the proxy's rolling sample count, not new samples per window: report the largest.
  const serverN = Math.max(0, ...windows.map((d) => num(d, 'srvN') ?? 0));
  const measured = agg('srvN', 'srvP50', 'srvP90');
  const srv = serverN >= MIN_SERVER_SAMPLES ? { ...measured, n: serverN } : { p50: null, p90: null, n: serverN };
  const step = agg('stepN', 'stepP50', 'stepP90');
  const frame = agg(null, 'frameP50', 'frameP90');
  const jitters = windows.flatMap((d) => (num(d, 'stepJitter') === null ? [] : [num(d, 'stepJitter')!]));
  const longFrames = windows.reduce((a, d) => a + (num(d, 'longFrames') ?? 0), 0);
  const connects = windows.flatMap((d) => (num(d, 'connectMs') === null ? [] : [num(d, 'connectMs')!]));

  // A step confirm contains the server turnaround, so a larger turnaround is mispaired.
  const implausible = srv.p50 !== null && step.p50 !== null && srv.p50 > step.p50;
  const serverP50 = implausible ? null : srv.p50;
  const serverNote = implausible ? 'exceeds step confirm: not counted'
    : srv.p50 === null && serverN > 0 ? `too few answered requests (under ${MIN_SERVER_SAMPLES})`
      : `OT server turnaround${connects.length ? `, TCP connect ${r1(pct(connects, 50))} ms` : ''}`;

  const rows: LatencyBreakdown['rows'] = [
    { hop: 'TV ↔ proxy RTT', ...rtt, note: 'Wi-Fi + proxy host' },
    { hop: 'proxy ↔ server', ...srv, note: serverNote },
    { hop: 'step confirm', ...step,
      note: jitters.length ? `walk from rest → confirmed, jitter ${r1(pct(jitters, 50))} ms` : 'walk from rest → confirmed' },
    { hop: 'frame time', ...frame, note: `${longFrames} frames ≥ ${LONG_FRAME_MS} ms` },
  ];

  // Each hop's share of a step's delay, in ms; frame time counts only what
  // it adds beyond one vsync (its p90, since jank is in the tail).
  const parts: Array<[string, number]> = [];
  if (rtt.p50 !== null) parts.push(['TV ↔ proxy network (Wi-Fi / host)', rtt.p50]);
  if (serverP50 !== null) parts.push(['OT server turnaround', serverP50]);
  if (step.p50 !== null && rtt.p50 !== null) {
    parts.push(serverP50 !== null
      ? ['server walk scheduling / client tick (step minus rtt and server)', Math.max(0, step.p50 - rtt.p50 - serverP50)]
      : ['server turnaround + walk scheduling / client tick (step minus rtt)', Math.max(0, step.p50 - rtt.p50)]);
  }
  if (frame.p90 !== null) parts.push(['device frame time (rendering)', Math.max(0, frame.p90 - VSYNC_MS)]);
  parts.sort((a, b) => b[1] - a[1]);
  const verdict = !parts.length
    ? 'no latency samples (play with --metrics against a proxy that answers the probe)'
    : `biggest contributor: ${parts[0][0]} ~${Math.round(parts[0][1])} ms`
      + (rtt.p50 === null ? ' (no proxy probe answers: is the proxy up to date?)' : '');
  return { rows, verdict };
}

/** Table lines for the report. */
export function formatLatency(b: LatencyBreakdown): string[] {
  const cell = (v: number | null): string => (v === null ? '-' : `${v}`).padStart(7);
  return [
    `${'hop'.padEnd(16)}${'p50 ms'.padStart(7)}${'p90 ms'.padStart(7)}${'n'.padStart(6)}  note`,
    ...b.rows.map((r) => `${r.hop.padEnd(16)}${cell(r.p50)}${cell(r.p90)}${String(r.n).padStart(6)}  ${r.note}`),
    b.verdict,
  ];
}
