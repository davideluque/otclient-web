import type { AnimationTiming } from './dat';

/** The file gives a range per phase; its middle keeps every client's timing steady. */
const phaseMs = ({ min, max }: { min: number; max: number }): number => Math.max(1, (min + max) / 2);

/** How long one pass over the phases takes. */
export function animationRunMs(timing: AnimationTiming): number {
  return timing.durations.reduce((sum, duration) => sum + phaseMs(duration), 0);
}

/** Some effects ask for hundreds of runs, which would leave them on the map for minutes. */
const MAX_REPEATED_MS = 5000;

/** How long an effect with this animation stays: it plays its runs once, then is gone. */
export function animationTotalMs(timing: AnimationTiming): number {
  const run = animationRunMs(timing);
  const runs = Math.min(Math.max(1, timing.loopCount), Math.max(1, Math.floor(MAX_REPEATED_MS / run)));
  return run * runs;
}

/** Phase shown `elapsed` ms after the start of an animation that repeats forever. */
export function loopingPhaseAt(timing: AnimationTiming, elapsed: number): number {
  const { durations } = timing;
  const last = durations.length - 1;
  const run = animationRunMs(timing);
  // Back and forth shows the two end phases once per swing.
  const back = timing.loopCount === -1 ? run - phaseMs(durations[0]) - phaseMs(durations[last]) : 0;
  let left = elapsed % (run + Math.max(0, back));
  for (let phase = 0; phase <= last; phase++) {
    left -= phaseMs(durations[phase]);
    if (left < 0) return phase;
  }
  for (let phase = last - 1; phase > 0; phase--) {
    left -= phaseMs(durations[phase]);
    if (left < 0) return phase;
  }
  return 0;
}

/** Phase of an animation that plays its runs once; -1 when it is over. */
export function playedPhaseAt(timing: AnimationTiming, elapsed: number): number {
  return elapsed >= animationTotalMs(timing) ? -1 : loopingPhaseAt(timing, elapsed);
}
