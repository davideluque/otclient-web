/** The usual value covers this long, so one odd sample does not move it. */
const USUAL_MS = 15_000;
/** A spike stays readable this long. */
const WORST_MS = 5000;
/** A worst value closer than this to the usual one is not worth a second number: one picture at 30 a second. */
const CLEARLY_MORE_MS = 35;

/** The last seconds of one measurement: what is usual, and the worst of late. */
export class RecentValues {
  private values: { at: number; ms: number; worst: number }[] = [];

  push(ms: number, worst = ms): void {
    this.forget();
    this.values.push({ at: performance.now(), ms, worst });
  }

  get size(): number {
    return this.values.length;
  }

  /** When the last value came; -Infinity without one. */
  get lastAt(): number {
    return this.values.at(-1)?.at ?? -Infinity;
  }

  /** The median, or null when nothing was measured lately. */
  usual(): number | null {
    this.forget();
    if (!this.values.length) return null;
    const sorted = this.values.map((v) => v.ms).sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
  }

  /** Null when nothing was measured in the last seconds. */
  worst(): number | null {
    const since = performance.now() - WORST_MS;
    const late = this.values.filter((v) => v.at >= since);
    return late.length ? Math.max(...late.map((v) => v.worst)) : null;
  }

  private forget(): void {
    const since = performance.now() - USUAL_MS;
    this.values = this.values.filter((v) => v.at >= since);
  }
}

/** One number that is never longer than "999 ms": "1.3 s" from a second on. */
export function shortMs(ms: number): string {
  return Math.round(ms) < 1000 ? Math.round(ms) + ' ms' : (Math.min(ms, 99_900) / 1000).toFixed(1) + ' s';
}

/** "38 ms", or "38–140 ms" while the worst is clearly more. */
export function showMs(usual: number, worst: number): string {
  const range = worst - usual >= CLEARLY_MORE_MS ? `–${Math.round(worst)}` : '';
  return `${Math.round(usual)}${range} ms`;
}
