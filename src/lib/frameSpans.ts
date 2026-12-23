/**
 * Long-frame attribution (#690): cheap per-subsystem timers that say
 * which work ran between two animation frames, so a frame over 50 ms can
 * be blamed on a phase without a profiler attached.
 *
 * Producers bracket their work with spanBegin(phase) / spanEnd(). While
 * no collector is installed (the default; ?metrics=1 with ?playtest=1
 * installs one) both are a single null check. Spans nest: a renderer
 * update triggered from a packet handler counts as `update`, and only
 * the remainder as `packets`, so the phase times of a frame add up to at
 * most the script time that ran in it.
 *
 * Imports only Node-loadable .ts files: the playtest report loads it in Node.
 */
import { LONG_FRAME_MS } from './playtest/latency.ts';

export { LONG_FRAME_MS };

export const FRAME_PHASES = [
  /** Server packets parsed and applied to the world (renderer work excluded). */
  'packets',
  /** Renderer update outside its sub-phases (motion, keys, glide). */
  'update',
  /** Tile floors rebuilt (renderer repaint). */
  'repaint',
  /** Creature layer redrawn (bodies, nameplates). */
  'creatures',
  /** Night light overlay: tile-light scan and render-texture pass. */
  'light',
  /** Magic effects, missiles, target square and floating combat text. */
  'effects',
  /** Pixi scene render and GPU submit. */
  'render',
  /** Minimap capture and canvas refresh. */
  'minimap',
  /** 500 ms animated-scenery frame step. */
  'itemAnim',
  /** Walk controller tick (input sampling, walk sends). */
  'walk',
  /** Atlas page or other texture upload outside the render. */
  'upload',
] as const;

export type FramePhase = typeof FRAME_PHASES[number];

const PHASE_INDEX: Record<FramePhase, number> = Object.fromEntries(
  FRAME_PHASES.map((p, i) => [p, i]),
) as Record<FramePhase, number>;
const MAX_DEPTH = 16;

export interface FrameSpanTotals {
  /** Exclusive ms per phase since the last take, in FRAME_PHASES order. */
  ms: Float64Array;
  /** Completed spans per phase since the last take. */
  count: Uint16Array;
}

/** What begin returns and end takes: the span's stack depth, or -1. */
export type SpanToken = number;

export interface FrameSpans {
  begin(phase: FramePhase): SpanToken;
  /**
   * Close the span `token` opened, and any span opened inside it that a
   * throw left open. A token already closed is ignored.
   */
  end(token: SpanToken): void;
  /** Totals since the previous take (a view reused by the next take). */
  take(): FrameSpanTotals;
}

/**
 * Stack-based exclusive timers. Fixed-size typed arrays: nothing is
 * allocated per span or per frame.
 */
export function createFrameSpans(now: () => number = () => performance.now()): FrameSpans {
  const ms = new Float64Array(FRAME_PHASES.length);
  const count = new Uint16Array(FRAME_PHASES.length);
  const outMs = new Float64Array(FRAME_PHASES.length);
  const outCount = new Uint16Array(FRAME_PHASES.length);
  const stackPhase = new Int8Array(MAX_DEPTH);
  const stackStart = new Float64Array(MAX_DEPTH);
  const stackChild = new Float64Array(MAX_DEPTH);
  let depth = 0;
  const pop = (t: number): void => {
    depth--;
    const total = t - stackStart[depth];
    const i = stackPhase[depth];
    ms[i] += Math.max(0, total - stackChild[depth]);
    if (count[i] < 0xffff) count[i]++;
    if (depth > 0) stackChild[depth - 1] += total;
  };
  return {
    begin(phase) {
      // Spans deeper than MAX_DEPTH are not timed; their end is a no-op.
      if (depth >= MAX_DEPTH) return -1;
      stackPhase[depth] = PHASE_INDEX[phase];
      stackStart[depth] = now();
      stackChild[depth] = 0;
      return depth++;
    },
    end(token) {
      if (token < 0 || token >= depth) return;
      const t = now();
      while (depth > token) pop(t);
    },
    take() {
      outMs.set(ms);
      outCount.set(count);
      ms.fill(0);
      count.fill(0);
      return { ms: outMs, count: outCount };
    },
  };
}

let active: FrameSpans | null = null;
const watchers = new Set<(on: boolean) => void>();

/** Install (or remove) the collector the producers report to. */
export function setFrameSpans(next: FrameSpans | null): void {
  const was = active !== null;
  active = next;
  if (was !== (next !== null)) for (const w of watchers) w(next !== null);
}

/**
 * Follow whether a collector is installed (called now and on each change),
 * for producers that hook in only while one is, like the Pixi render
 * timers. Returns the remover.
 */
export function watchFrameSpans(watcher: (on: boolean) => void): () => void {
  watchers.add(watcher);
  watcher(active !== null);
  return () => { watchers.delete(watcher); };
}

/** Open a span; pass the token to spanEnd, in a finally. -1 when not collecting. */
export function spanBegin(phase: FramePhase): SpanToken {
  return active ? active.begin(phase) : -1;
}

export function spanEnd(token: SpanToken): void {
  if (token >= 0) active?.end(token);
}

/** Run `fn` as one span; a plain call while no collector is installed. */
export function inSpan<T>(phase: FramePhase, fn: () => T): T {
  if (!active) return fn();
  const token = active.begin(phase);
  try {
    return fn();
  } finally {
    spanEnd(token);
  }
}

export type LongFrameData = Record<string, number | string>;

export interface LongFrameTracker {
  /**
   * Called once per animation frame with the interval since the previous
   * one and the heap size now (0 when unknown). Returns the long frame's
   * event data, or null for a normal frame.
   */
  frame(deltaMs: number, heapBytes: number): LongFrameData | null;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Per frame: take the phase totals since the last frame, and for a frame
 * of LONG_FRAME_MS or more describe where its time went. `other` is the
 * interval no span covers (GC, style/layout, compositor, GPU wait, idle
 * until vsync); a heap drop since the previous frame marks a GC.
 */
export function createLongFrameTracker(spans: FrameSpans, thresholdMs = LONG_FRAME_MS): LongFrameTracker {
  let lastHeap = 0;
  return {
    frame(deltaMs, heapBytes) {
      const totals = spans.take();
      const heapDrop = lastHeap > 0 && heapBytes > 0 && heapBytes < lastHeap ? lastHeap - heapBytes : 0;
      lastHeap = heapBytes;
      if (deltaMs < thresholdMs) return null;
      const data: LongFrameData = { ms: r1(deltaMs) };
      let covered = 0;
      let top = '';
      let topMs = 0;
      for (let i = 0; i < FRAME_PHASES.length; i++) {
        const v = totals.ms[i];
        if (v <= 0 && totals.count[i] === 0) continue;
        covered += v;
        data[FRAME_PHASES[i]] = r1(v);
        if (totals.count[i] > 1) data[`${FRAME_PHASES[i]}N`] = totals.count[i];
        if (v > topMs) { topMs = v; top = FRAME_PHASES[i]; }
      }
      const other = Math.max(0, deltaMs - covered);
      data.other = r1(other);
      if (heapDrop > 0) data.gcKB = Math.round(heapDrop / 1024);
      // The dominant cause: the biggest phase, or GC / other when nothing
      // timed covers most of the frame.
      data.top = other > topMs ? (heapDrop > 0 ? 'gc' : 'other') : top;
      return data;
    },
  };
}

export interface LongFrameRow { phase: string; frames: number; totalMs: number; meanMs: number; maxMs: number }

export interface LongFrameSummary {
  count: number;
  maxMs: number;
  /** Long frames per dominant cause. */
  byTop: Array<[string, number]>;
  /** Per phase across all long frames, biggest total first. */
  rows: LongFrameRow[];
}

/** Across a session's long-frame events. */
export function summarizeLongFrames(events: readonly LongFrameData[]): LongFrameSummary {
  const tops = new Map<string, number>();
  const rows = new Map<string, LongFrameRow>();
  let maxMs = 0;
  for (const e of events) {
    maxMs = Math.max(maxMs, typeof e.ms === 'number' ? e.ms : 0);
    if (typeof e.top === 'string') tops.set(e.top, (tops.get(e.top) ?? 0) + 1);
    for (const phase of [...FRAME_PHASES, 'other']) {
      const v = e[phase];
      if (typeof v !== 'number') continue;
      const row = rows.get(phase) ?? { phase, frames: 0, totalMs: 0, meanMs: 0, maxMs: 0 };
      row.frames++;
      row.totalMs += v;
      row.maxMs = Math.max(row.maxMs, v);
      rows.set(phase, row);
    }
  }
  const sorted = [...rows.values()]
    .map((r) => ({ ...r, totalMs: r1(r.totalMs), meanMs: r1(r.totalMs / r.frames), maxMs: r1(r.maxMs) }))
    .sort((a, b) => b.totalMs - a.totalMs);
  return {
    count: events.length,
    maxMs: r1(maxMs),
    byTop: [...tops].sort((a, b) => b[1] - a[1]),
    rows: sorted,
  };
}

/** Table lines for the playtest report. */
export function formatLongFrames(s: LongFrameSummary): string[] {
  if (!s.count) return ['no frames ≥ 50 ms recorded'];
  return [
    `${s.count} frames ≥ ${LONG_FRAME_MS} ms (max ${s.maxMs} ms); dominant: `
      + s.byTop.map(([k, n]) => `${k} ${n}`).join(', '),
    `${'phase'.padEnd(10)}${'frames'.padStart(7)}${'total ms'.padStart(10)}${'mean'.padStart(8)}${'max'.padStart(8)}`,
    ...s.rows.map((r) => `${r.phase.padEnd(10)}${String(r.frames).padStart(7)}${String(r.totalMs).padStart(10)}`
      + `${String(r.meanMs).padStart(8)}${String(r.maxMs).padStart(8)}`),
  ];
}
