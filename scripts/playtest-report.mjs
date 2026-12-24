#!/usr/bin/env node
// Summarize playtest results written by the proxy's /playtest sink.
//
//   npm run playtest:report [-- <file>] [--since <session|minutes>]
//
// Default file: .local/playtest/results.jsonl. --since 30 keeps the last 30
// minutes; --since <session id> keeps that session and every later one.
// Prints one block per session, newest first: an automatic summary of each
// check's measurements, then the player's verdicts and notes, then (when
// recorded) the latency breakdown — which hop costs a step's delay — and the
// long-frame attribution (metrics mode): which subsystem ran in each slow frame.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLAYTEST_CHECKS } from '../src/lib/playtest/checks.ts';
import { formatLatency, summarizeLatency } from '../src/lib/playtest/latency.ts';
import { formatLongFrames, summarizeLongFrames } from '../src/lib/frameSpans.ts';

export const DEFAULT_FILE = '.local/playtest/results.jsonl';
/** A press held at most this long counts as a tap. */
const TAP_MAX_HOLD_MS = 300;

export function parseLines(text) {
  return text.split('\n').flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const e = JSON.parse(line);
      return e && typeof e === 'object' && typeof e.session === 'string' ? [{ ...e, data: e.data ?? {} }] : [];
    } catch {
      return [];
    }
  });
}

/** Keep events since `since` (minutes as a number string, or a session id). */
export function filterSince(events, since, now = Date.now()) {
  if (since === undefined) return events;
  if (/^\d+(\.\d+)?$/.test(since)) {
    const from = now - Number(since) * 60_000;
    return events.filter((e) => (e.received ?? e.t) >= from);
  }
  const first = events.filter((e) => e.session === since).map((e) => e.received ?? e.t);
  if (!first.length) return [];
  const from = Math.min(...first);
  return events.filter((e) => (e.received ?? e.t) >= from);
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};
const time = (ms) => new Date(ms).toISOString().slice(11, 19);
const hex = (n) => '#' + Number(n).toString(16).padStart(6, '0');

const SUMMARIES = {
  tap(events) {
    const presses = events.filter((e) => e.kind === 'tap').map((e) => e.data);
    if (!presses.length) return ['no presses recorded'];
    const taps = presses.filter((p) => p.holdMs <= TAP_MAX_HOLD_MS);
    const by = (n) => taps.filter((p) => p.steps === n).length;
    const sources = [...new Set(taps.map((p) => p.source))].join('/') || '-';
    const unsent = taps.filter((p) => p.sends === 0);
    const gates = [...new Set(unsent.map((p) => p.gate ?? '?'))]
      .map((g) => `${g} ${unsent.filter((p) => (p.gate ?? '?') === g).length}`).join(', ');
    const lost = presses.filter((p) => p.steps < p.sends).length;
    return [
      `${taps.length} taps (held ≤ ${TAP_MAX_HOLD_MS} ms, via ${sources}): ${by(1)} one-step, `
        + `${taps.filter((p) => p.steps >= 2).length} two-or-more-step, ${by(0)} no-step`,
      `sends per tap: ${taps.map((p) => p.sends).join(' ') || '-'}; hold ms median ${median(taps.map((p) => p.holdMs))}`,
      `taps that sent nothing: ${unsent.length}${gates ? ` (held back by: ${gates})` : ''}; `
        + `presses with a send the server never walked: ${lost}`,
      `${presses.length - taps.length} longer holds (walking)`,
    ];
  },
  turn(events) {
    const t = { match: 0, replaced: 0, glide: 0, flush: 0, expire: 0 };
    for (const e of events.filter((x) => x.kind === 'turn')) for (const k of Object.keys(t)) t[k] += e.data[k] ?? 0;
    if (!t.match && !t.replaced && !t.glide && !t.flush && !t.expire) return ['no walk confirmations recorded'];
    return [`confirmations: ${t.match} matched, ${t.replaced} replaced-queued-step glides, `
      + `${t.glide} one-tile-off glides (were snaps), ${t.flush} flushes (snap), `
      + `${t.expire} predicted steps never walked (snap back)`];
  },
  idle(events) {
    const s = events.filter((e) => e.kind === 'idle').map((e) => e.data);
    if (!s.length) return ['no 10 s standing-still windows recorded'];
    return [
      `${s.length} still windows: fps median ${median(s.map((d) => d.fps))} (min ${Math.min(...s.map((d) => d.fps))}), `
        + `frame p50 ${median(s.map((d) => d.frameP50))} ms, frame p90 worst ${Math.max(...s.map((d) => d.frameP90))} ms, `
        + `max frame ${Math.max(...s.map((d) => d.frameMax))} ms`,
      `animated sprites median ${median(s.map((d) => d.animated))}, animation timer running in `
        + `${s.filter((d) => d.animating).length}/${s.length} windows`,
    ];
  },
  battle(events) {
    const s = events.filter((e) => e.kind === 'battle').map((e) => e.data);
    if (!s.length) return ['no Battle contents recorded'];
    const max = (k) => Math.max(...s.map((d) => d[k] ?? 0));
    const sum = (k) => s.reduce((a, d) => a + (d[k] ?? 0), 0);
    return [`${s.length} changes, up to ${max('entries')} entries; max distance ${max('maxDist')} `
      + `(x ${max('maxDx')}, y ${max('maxDy')}); off-floor entries ${sum('offFloor')}, beyond 9x/7y ${sum('outOfRange')}; `
      + `list open in ${s.filter((d) => d.visible).length}/${s.length}`];
  },
  blood(events) {
    const s = events.filter((e) => e.kind === 'fluid').map((e) => e.data);
    if (!s.length) return ['no splashes or fluids drawn'];
    return ['itemId  subtype  pattern', ...s.map((d) =>
      `${String(d.itemId).padEnd(7)} ${String(d.subtype).padEnd(8)} ${d.pattern}`)];
  },
  night(events) {
    const s = events.filter((e) => e.kind === 'light').map((e) => e.data);
    if (!s.length) return ['no light levels recorded'];
    const levels = s.map((d) => d.level);
    const last = s[s.length - 1];
    return [`${s.length} light changes, server level ${Math.min(...levels)}–${Math.max(...levels)}; `
      + `last: level ${last.level} colour ${last.color}, ${last.mode} ${last.brightness}%, ambient ${hex(last.ambient)}`];
  },
  black(events) {
    const s = events.filter((e) => e.kind === 'cells').map((e) => e.data);
    if (!s.length) return ['no black cells recorded'];
    const stuck = s.filter((d) => d.stuck);
    return [`${stuck.length} stuck-unpainted samples (max ${Math.max(0, ...stuck.map((d) => d.unpainted))} cells), `
      + `${s.length - stuck.length} missing-tile changes (max ${Math.max(...s.map((d) => d.missing))} cells)`,
    ...stuck.slice(0, 10).map((d) => `  unpainted ${d.unpainted} at dx ${d.uMinDx}..${d.uMaxDx} dy ${d.uMinDy}..${d.uMaxDy}, `
      + `z ${d.z}, repaint pending ${d.pendingMs} ms`)];
  },
  fastwalk(events) {
    const s = events.filter((e) => e.kind === 'step').map((e) => e.data);
    if (!s.length) return ['no creature move arrived before 70% of its step time'];
    return [`${s.length} early moves (+${s.reduce((a, d) => a + (d.suppressed ?? 0), 0)} rate-limited)`,
      ...s.slice(0, 10).map((d) => `  step ${d.stepMs} ms, next move arrived after ${d.arrivalMs ?? d.intervalMs} ms, speed ${d.speed}, `
        + `ground ${d.groundFrom}->${d.groundTo}${d.diagonal ? ' diag' : ''}, streak ${d.streak}, queued ${d.queued}`)];
  },
  follow(events) {
    const s = events.filter((e) => e.kind === 'run').map((e) => e.data);
    if (!s.length) return ['no follow or chase walks recorded'];
    return s.slice(0, 10).map((d) => `${d.steps} server steps, glide ${d.stepMs} ms, `
      + `stand between glides max ${d.gapMaxMs} ms mean ${d.gapMeanMs} ms`);
  },
  metrics(events) {
    const s = events.filter((e) => e.kind === 'boot').map((e) => e.data);
    if (!s.length) return ['no game entry recorded'];
    return s.map((d) => `entry: tv ${d.tv}, metrics param ${d.metricsParam}, readout visible ${d.overlayVisible}`
      + (d.tv && !d.metricsParam && d.overlayVisible ? '  (compare with the saved Show frame rate and ping choice)' : ''));
  },
};

function describeSession(events) {
  const start = events.find((e) => e.kind === 'start')?.data ?? {};
  const flags = ['tv', 'gamepad', 'coarse'].filter((k) => start[k]).join(', ') || 'desktop';
  const times = events.map((e) => e.received ?? e.t);
  return `Session ${events[0].session}  ${new Date(Math.min(...times)).toISOString().slice(0, 10)} `
    + `${time(Math.min(...times))}–${time(Math.max(...times))} UTC  (${flags}${start.w ? `, ${start.w}x${start.h}` : ''})`;
}

export function summarize(events) {
  if (!events.length) return 'No playtest results.\n';
  const sessions = new Map();
  for (const e of events) {
    if (!sessions.has(e.session)) sessions.set(e.session, []);
    sessions.get(e.session).push(e);
  }
  const latest = (evs) => Math.max(...evs.map((e) => e.received ?? e.t));
  const ordered = [...sessions.values()].sort((a, b) => latest(b) - latest(a));
  const out = [];
  for (const evs of ordered) {
    out.push(describeSession(evs), '');
    for (const check of PLAYTEST_CHECKS) {
      const mine = evs.filter((e) => e.check === check.id);
      const verdicts = mine.filter((e) => e.kind === 'verdict');
      const measured = SUMMARIES[check.id];
      if (check.tvOnly && !evs.some((e) => e.kind === 'start' && e.data.tv)) continue;
      out.push(`[${check.id}] ${check.title} (${check.issue}) — expect: ${check.verdictHint}`);
      if (measured) for (const line of measured(mine)) out.push(`    ${line}`);
      if (!verdicts.length) out.push('    verdict: (none yet)');
      for (const v of verdicts) {
        out.push(`    verdict: ${v.data.ok ? 'OK' : 'BAD'}${v.data.note ? ` — "${v.data.note}"` : ''}  (${time(v.received ?? v.t)})`);
      }
    }
    const windows = evs.filter((e) => e.check === 'latency' && e.kind === 'window').map((e) => e.data);
    if (windows.length) {
      out.push(`[latency] Where a step's delay goes (${windows.length} × 10 s windows; docs/playtest.md)`);
      for (const line of formatLatency(summarizeLatency(windows))) out.push(`    ${line}`);
    }
    const longFrames = evs.filter((e) => e.check === 'latency' && e.kind === 'longframe').map((e) => e.data);
    if (longFrames.length) {
      out.push('[longframes] What ran in each frame ≥ 50 ms (exclusive ms per phase; other = GC, layout, GPU, idle)');
      for (const line of formatLongFrames(summarizeLongFrames(longFrames))) out.push(`    ${line}`);
    }
    out.push('');
  }
  return out.join('\n');
}

function main(argv) {
  let file = DEFAULT_FILE;
  let since;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--since') since = argv[++i];
    else file = argv[i];
  }
  let text;
  try {
    text = readFileSync(resolve(file), 'utf8');
  } catch {
    console.error(`No results at ${resolve(file)}. Play with ?playtest=1 (proxy restarted) first.`);
    process.exit(1);
  }
  process.stdout.write(summarize(filterSince(parseLines(text), since)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
