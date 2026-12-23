import { describe, expect, it } from 'vitest';
import {
  createFrameSpans, createLongFrameTracker, formatLongFrames, inSpan, setFrameSpans, spanBegin, spanEnd,
  summarizeLongFrames, FRAME_PHASES,
} from '../lib/frameSpans';
// @ts-expect-error -- plain .mjs script without types
import { summarize } from '../../scripts/playtest-report.mjs';

function clock(): { now: () => number; advance: (ms: number) => void } {
  let t = 0;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

const phaseMs = (ms: Float64Array, phase: string): number => ms[FRAME_PHASES.indexOf(phase as never)];

describe('createFrameSpans', () => {
  it('times nested spans exclusively', () => {
    const c = clock();
    const spans = createFrameSpans(c.now);
    spans.begin('packets');
    c.advance(5);
    spans.begin('update');
    c.advance(3);
    spans.begin('repaint');
    c.advance(20);
    spans.end();
    c.advance(2);
    spans.end();
    c.advance(1);
    spans.end();
    const t = spans.take();
    expect(phaseMs(t.ms, 'packets')).toBe(6);
    expect(phaseMs(t.ms, 'update')).toBe(5);
    expect(phaseMs(t.ms, 'repaint')).toBe(20);
    expect(t.count[FRAME_PHASES.indexOf('repaint')]).toBe(1);
  });

  it('resets on take and ignores an unmatched end', () => {
    const c = clock();
    const spans = createFrameSpans(c.now);
    spans.end();
    spans.begin('render');
    c.advance(4);
    spans.end();
    spans.begin('render');
    c.advance(4);
    spans.end();
    const first = spans.take();
    expect(phaseMs(first.ms, 'render')).toBe(8);
    expect(first.count[FRAME_PHASES.indexOf('render')]).toBe(2);
    const second = spans.take();
    expect(phaseMs(second.ms, 'render')).toBe(0);
  });

  it('balances spans past the depth limit', () => {
    const c = clock();
    const spans = createFrameSpans(c.now);
    for (let i = 0; i < 20; i++) spans.begin('update');
    c.advance(10);
    for (let i = 0; i < 20; i++) spans.end();
    spans.begin('light');
    c.advance(3);
    spans.end();
    const t = spans.take();
    expect(phaseMs(t.ms, 'update')).toBe(10);
    expect(phaseMs(t.ms, 'light')).toBe(3);
  });
});

describe('global span hooks', () => {
  it('are no-ops without a collector and report to one when installed', () => {
    expect(inSpan('minimap', () => 7)).toBe(7);
    spanBegin('walk');
    spanEnd();
    const c = clock();
    const spans = createFrameSpans(c.now);
    setFrameSpans(spans);
    try {
      inSpan('minimap', () => c.advance(9));
      expect(() => inSpan('walk', () => { c.advance(1); throw new Error('boom'); })).toThrow('boom');
      const t = spans.take();
      expect(phaseMs(t.ms, 'minimap')).toBe(9);
      expect(phaseMs(t.ms, 'walk')).toBe(1);
    } finally {
      setFrameSpans(null);
    }
  });
});

describe('createLongFrameTracker', () => {
  it('reports only long frames, with the dominant phase', () => {
    const c = clock();
    const spans = createFrameSpans(c.now);
    const tracker = createLongFrameTracker(spans);
    spans.begin('render');
    c.advance(8);
    spans.end();
    expect(tracker.frame(16.7, 1000)).toBeNull();
    spans.begin('repaint');
    c.advance(40);
    spans.end();
    spans.begin('render');
    c.advance(10);
    spans.end();
    spans.begin('render');
    c.advance(2);
    spans.end();
    expect(tracker.frame(66.7, 2000)).toEqual({ ms: 66.7, repaint: 40, render: 12, renderN: 2, other: 14.7, top: 'repaint' });
  });

  it('blames GC when untimed time dominates after a heap drop', () => {
    const c = clock();
    const spans = createFrameSpans(c.now);
    const tracker = createLongFrameTracker(spans);
    tracker.frame(16, 8 * 1024 * 1024);
    spans.begin('render');
    c.advance(5);
    spans.end();
    expect(tracker.frame(80, 6 * 1024 * 1024)).toEqual({ ms: 80, render: 5, other: 75, gcKB: 2048, top: 'gc' });
    expect(tracker.frame(80, 6 * 1024 * 1024)).toEqual({ ms: 80, other: 80, top: 'other' });
  });
});

describe('summarizeLongFrames', () => {
  it('totals each phase across long frames', () => {
    const s = summarizeLongFrames([
      { ms: 60, repaint: 40, render: 10, other: 10, top: 'repaint' },
      { ms: 120, render: 10, other: 110, gcKB: 900, top: 'gc' },
      { ms: 55, repaint: 30, other: 25, top: 'repaint' },
    ]);
    expect(s.count).toBe(3);
    expect(s.maxMs).toBe(120);
    expect(s.byTop).toEqual([['repaint', 2], ['gc', 1]]);
    expect(s.rows.map((r) => [r.phase, r.frames, r.totalMs, r.meanMs, r.maxMs])).toEqual([
      ['other', 3, 145, 48.3, 110],
      ['repaint', 2, 70, 35, 40],
      ['render', 2, 20, 10, 10],
    ]);
    expect(formatLongFrames(s)[0]).toBe('3 frames ≥ 50 ms (max 120 ms); dominant: repaint 2, gc 1');
    expect(formatLongFrames(summarizeLongFrames([]))).toEqual(['no frames ≥ 50 ms recorded']);
  });

  it('prints a [longframes] block in the playtest report', () => {
    const ev = (kind: string, data: Record<string, unknown>, t: number): Record<string, unknown> =>
      ({ session: 's1', t, check: 'latency', kind, data });
    const out: string = summarize([
      { session: 's1', t: 1, check: 'session', kind: 'start', data: { tv: true } },
      ev('longframe', { ms: 70, repaint: 50, other: 20, top: 'repaint' }, 2),
    ]);
    expect(out).toContain('[longframes]');
    expect(out).toContain('1 frames ≥ 50 ms (max 70 ms); dominant: repaint 1');
  });
});
