import { describe, expect, it } from 'vitest';
import { computeAmbient, NIGHT_AMBIENT } from '../lib/lighting';

describe('live ambient palette', () => {
  it('reaches the map viewer moonlight at night and neutral daylight at noon', () => {
    expect(computeAmbient(40, 215, 100)).toBe(NIGHT_AMBIENT.ambientColor);
    expect(computeAmbient(250, 215, 100)).toBe(0xfafafa);
  });

  it('interpolates through twilight and below the night level without a jump', () => {
    expect(computeAmbient(145, 215, 100)).toBe(0x9da1b1);
    expect(computeAmbient(20, 215, 100)).toBe(0x202434);
    expect(computeAmbient(0, 215, 100)).toBe(0);
  });

  it('honours custom server colours and the existing brightness slider', () => {
    expect(computeAmbient(40, 180, 100)).toBe(0x280000);
    expect(computeAmbient(40, 215, 50)).toBe(0x202434);
  });
});
