// @vitest-environment happy-dom
import {afterEach, expect, it} from 'vitest';
import {computeAmbient, computePlayerAmbient, loadLightMode, resetBrightnessCache, saveLightMode, saveBrightness} from '../lib/lighting';

afterEach(() => { localStorage.clear(); resetBrightnessCache(); });

it.each([40,250])('provides fixed daylight, mid-grey and darkness at server level %i', level => {
  expect([0,50,100].map(pct => computePlayerAmbient(level, 215, 'fixed', pct)))
    .toEqual([0,0x808080,0xffffff]);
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
