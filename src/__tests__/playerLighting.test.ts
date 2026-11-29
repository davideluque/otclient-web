// @vitest-environment happy-dom
import {afterEach, expect, it} from 'vitest';
import {NIGHT_AMBIENT, computeAmbient, computePlayerAmbient, loadLightMode, resetBrightnessCache, saveLightMode, saveBrightness} from '../lib/lighting';

afterEach(() => { localStorage.clear(); resetBrightnessCache(); });

it.each([40,250])('fixed mode is black, moonlight and white at 0, 28 and 100 percent at level %i', level => {
  expect([0,28,100].map(pct => computePlayerAmbient(level, 215, 'fixed', pct)))
    .toEqual([0,NIGHT_AMBIENT.ambientColor,0xffffff]);
});

it('fixed mode keeps the blue hue below the moonlight point and gets brighter monotonically', () => {
  const sum = (c: number) => (c >> 16) + ((c >> 8) & 255) + (c & 255);
  let prev = -1;
  for (let pct = 0; pct <= 100; pct++) {
    const c = computePlayerAmbient(40, 215, 'fixed', pct);
    expect(sum(c)).toBeGreaterThanOrEqual(prev);
    prev = sum(c);
    if (pct >= 5 && pct <= 28) expect(c & 255).toBeGreaterThan(c >> 16);
  }
});

it('follow mode outputs are unchanged', () => {
  expect([0,40,250].map(level => computePlayerAmbient(level,215,'follow',100)))
    .toEqual([0,40,250].map(level => computeAmbient(level,215,100)));
  expect(computePlayerAmbient(40,215,'follow',100)).toBe(0x404868);
  expect(computePlayerAmbient(250,215,'follow',100)).toBe(0xfafafa);
});

it.each([40,250])('follows the server palette at adjustable strength at level %i', level => {
  const server = computeAmbient(level,215,100);
  expect(computePlayerAmbient(level,215,'follow',100)).toBe(server);
  expect(computePlayerAmbient(level,215,'follow',0)).toBe(0xffffff);
  const half = computePlayerAmbient(level,215,'follow',50);
  for (const shift of [16,8,0]) {
    const full = (server >> shift) & 255;
    expect((half >> shift) & 255).toBe(Math.round((255 + full) / 2));
  }
});

it('migrates dimmed daylight to fixed mode and preserves an explicit follow choice', () => {
  expect(loadLightMode()).toBe('follow');
  localStorage.setItem('jamera.brightness','35');
  resetBrightnessCache();
  expect(loadLightMode()).toBe('fixed');
  saveLightMode('follow');
  resetBrightnessCache();
  expect(loadLightMode()).toBe('follow');
});

it('remembers follow mode when the first change is a slider edit', () => {
  saveBrightness(50);
  resetBrightnessCache();
  expect(loadLightMode()).toBe('follow');
});

it('fixed 15% is tinted blue, not neutral grey (field value was #262626)', () => {
  const c = computePlayerAmbient(40, 215, 'fixed', 15);
  expect(c).not.toBe(0x262626);
  expect(c & 255).toBeGreaterThan(c >> 16);
});
