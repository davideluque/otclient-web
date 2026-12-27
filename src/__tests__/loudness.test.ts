import { expect, it } from 'vitest';
import { percentOf, strengthOf } from '../lib/audio/loudness';

it('sounds half as loud at 50%, which is 10 dB less, and keeps both ends', () => {
  expect(20 * Math.log10(strengthOf(50) / strengthOf(100))).toBeCloseTo(-10);
  expect(20 * Math.log10(strengthOf(25) / strengthOf(50))).toBeCloseTo(-10);
  expect(strengthOf(0)).toBe(0);
  expect(strengthOf(100)).toBe(1);
  expect(strengthOf(140)).toBe(1);
});

it('finds the volume that sounds like a strength', () => {
  for (let percent = 0; percent <= 100; percent++) expect(percentOf(strengthOf(percent))).toBe(percent);
});
