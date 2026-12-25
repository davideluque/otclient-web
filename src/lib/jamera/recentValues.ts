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
    this.values.push({ at: performance.now(), ms, worst });
  }

  /** The median, or null when nothing was measured lately. */
  usual(): number | null {
    const since = performance.now() - USUAL_MS;
    this.values = this.values.filter((v) => v.at >= since);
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
}

/** "38 ms", or "38–140 ms" while the worst is clearly more. */
export function showMs(usual: number, worst: number): string {
  const range = worst - usual >= CLEARLY_MORE_MS ? `–${Math.round(worst)}` : '';
  return `${Math.round(usual)}${range} ms`;
}
