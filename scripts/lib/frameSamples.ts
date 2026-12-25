// What each frame of a performance scene cost, seen from inside the page
// (scripts/perf-scenes.ts, a build of scripts/perf-build.mjs).

export interface FrameSample {
  /** Since the frame before. */
  ms: number;
  /** Main thread work by phase (src/lib/frameSpans.ts). */
  phases: Record<string, number>;
  /** How often Pixi built its list of everything to draw again, and how long that took. */
  rebuilds: number; rebuildMs: number;
  draws: number; uploads: number;
}

/** Runs in the page, before its own scripts. */
export function measureInPage(): void {
  interface Spans { take(): { ms: Float64Array; count: Uint16Array } }
  interface RenderGroups { _buildInstructions(...args: unknown[]): void }
  const w = window as unknown as {
    perf: unknown; perfSpans?: { createFrameSpans(): Spans; setFrameSpans(s: Spans): void; FRAME_PHASES: readonly string[] };
    jameraPixi?: { renderer: { renderGroup: RenderGroups } };
  };
  const counters = () => ({ rebuilds: 0, rebuildMs: 0, draws: 0, uploads: 0 });
  let now = counters(), frames: FrameSample[] = [];

  const textures = new Map<WebGLTexture, number>();
  for (const kind of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const proto = kind.prototype as unknown as Record<string, (this: WebGLRenderingContext, ...a: unknown[]) => unknown>;
    const before = (name: string, look: (gl: WebGLRenderingContext, a: unknown[]) => void) => {
      const own = proto[name];
      if (own) proto[name] = function (...a) { look(this, a); return own.apply(this, a); };
    };
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced']) before(name, () => { now.draws++; });
    before('texSubImage2D', () => { now.uploads++; });
    before('texImage2D', (gl, a) => {
      now.uploads++;
      const texture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      const { width, height } = a.length > 6 ? { width: a[3] as number, height: a[4] as number } : a[5] as ImageBitmap;
      if (texture) textures.set(texture, width * height * 4);
    });
    before('deleteTexture', (_, a) => { textures.delete(a[0] as WebGLTexture); });
  }

  let spans: Spans | undefined, last = 0;
  const hook = () => {
    if (spans || !w.perfSpans || !w.jameraPixi) return;
    w.perfSpans.setFrameSpans(spans = w.perfSpans.createFrameSpans());
    const groups = w.jameraPixi.renderer.renderGroup, own = groups._buildInstructions;
    groups._buildInstructions = function (...a) {
      const start = performance.now();
      own.apply(this, a);
      now.rebuilds++;
      now.rebuildMs += performance.now() - start;
    };
  };
  const tick = (at: number) => {
    hook();
    if (spans && last) {
      const { ms, count } = spans.take(), phases: Record<string, number> = {};
      w.perfSpans!.FRAME_PHASES.forEach((phase, i) => { if (count[i]) phases[phase] = ms[i]; });
      frames.push({ ms: at - last, phases, ...now });
    }
    now = counters();
    last = at;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  w.perf = {
    take: () => { const taken = frames; frames = []; return taken; },
    gpu: () => ({ textures: textures.size, mb: Math.round([...textures.values()].reduce((sum, bytes) => sum + bytes, 0) / 2 ** 20) }),
  };
}

const LONG_MS = 50;
const workOf = ({ phases }: FrameSample) => Object.values(phases).reduce((sum, ms) => sum + ms, 0);

/** Averages hide stutter: the high percentiles are what a player notices. */
export function summarize(frames: readonly FrameSample[]): Record<string, number> {
  const one = (n: number) => +n.toFixed(1);
  const percentiles = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    return (p: number) => one(sorted[Math.max(0, Math.ceil(p / 100 * sorted.length) - 1)] ?? 0);
  };
  const total = (of: (f: FrameSample) => number) => frames.reduce((sum, f) => sum + of(f), 0);
  const seconds = total(f => f.ms) / 1000 || 1, interval = percentiles(frames.map(f => f.ms)), work = percentiles(frames.map(workOf));
  return {
    frames: frames.length, p50: interval(50), p95: interval(95), p99: interval(99), max: interval(100), long: frames.filter(f => f.ms >= LONG_MS).length,
    work50: work(50), work95: work(95), work99: work(99), workMax: work(100),
    // The share of frames too: a slower run draws fewer frames, and so rebuilds less often in a second.
    rebuilds: one(total(f => f.rebuilds) / seconds), 'rebuilt%': Math.round(100 * frames.filter(f => f.rebuilds > 0).length / Math.max(1, frames.length)),
    rebuildMs: one(total(f => f.rebuildMs) / seconds),
    repaintMax: one(Math.max(0, ...frames.map(f => f.phases.repaint ?? 0))), lightMs: one(total(f => f.phases.light ?? 0) / seconds),
    draws: Math.round(total(f => f.draws) / Math.max(1, frames.length)), uploads: total(f => f.uploads),
  };
}
