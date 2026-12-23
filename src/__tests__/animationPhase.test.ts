import { expect, it } from 'vitest';
import type { AnimationTiming } from '../lib/dat';
import { animationTotalMs, loopingPhaseAt, playedPhaseAt } from '../lib/animationPhase';

const timing = (loopCount: number, ...ms: number[]): AnimationTiming => ({
  async: false, loopCount, startPhase: 0, durations: ms.map((d) => ({ min: d, max: d })),
});
const at = (t: AnimationTiming, times: number[]) => times.map((ms) => loopingPhaseAt(t, ms));

it('shows each phase for its own time, over and over', () => {
  expect(at(timing(0, 100, 300, 50), [0, 99, 100, 399, 400, 449, 450])).toEqual([0, 0, 1, 1, 2, 2, 0]);
});

it('swings back and forth when the file says so', () => {
  expect(at(timing(-1, 100, 100, 100, 100), [0, 100, 200, 300, 400, 500, 600])).toEqual([0, 1, 2, 3, 2, 1, 0]);
});

it('plays an effect its number of times, then ends', () => {
  const twice = timing(2, 100, 100);
  expect(animationTotalMs(twice)).toBe(400);
  expect([0, 150, 250, 399, 400].map((ms) => playedPhaseAt(twice, ms))).toEqual([0, 1, 0, 1, -1]);
});

it('ends an effect that asks for hundreds of runs after seconds, but never cuts a single run', () => {
  expect(animationTotalMs(timing(500, 100, 100))).toBe(5000);
  expect(animationTotalMs(timing(3, 8000))).toBe(8000);
});

it('survives phases without a duration', () => {
  expect(loopingPhaseAt(timing(0, 0, 0), 12345)).toBeLessThan(2);
});
