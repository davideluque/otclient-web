export interface Link {
  /** Added delay there and back. */
  rttMs: number;
  /** Each way, at random up to this much on top. */
  jitterMs: number;
  /** Nothing arrives for hiccupMs, every hiccupEveryMs (0: never). */
  hiccupMs: number; hiccupEveryMs: number;
}
export const DIRECT: Link = { rttMs: 0, jitterMs: 0, hiccupMs: 0, hiccupEveryMs: 0 };

/** Repeatable choices: the same scene every time. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Hands things on in order, each as late as the link says. */
export function delayLine<T>(link: () => Link, deliver: (value: T) => void, rand: () => number, now = () => performance.now()): (value: T) => void {
  let lastAt = 0;
  const waiting: T[] = [];
  return (value) => {
    const { rttMs, jitterMs, hiccupMs, hiccupEveryMs } = link(), t = now();
    if (!rttMs && !jitterMs && !hiccupMs && !waiting.length) return deliver(value);
    let at = t + rttMs / 2 + rand() * jitterMs;
    if (hiccupEveryMs && at % hiccupEveryMs < hiccupMs) at += hiccupMs - at % hiccupEveryMs;
    lastAt = Math.max(lastAt, at); // TCP keeps the order.
    waiting.push(value);
    // Timers can ring in another order, so each hands on whatever is first in line.
    setTimeout(() => deliver(waiting.shift()!), lastAt - t);
  };
}
