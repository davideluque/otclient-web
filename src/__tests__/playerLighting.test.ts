// @vitest-environment happy-dom
import {afterEach, expect, it} from 'vitest';
import {NIGHT_AMBIENT, computeAmbient, computePlayerAmbient, indoorShade, levelTint, levelsBelow, loadLightMode, resetBrightnessCache, roofTint, saveLightMode, saveBrightness} from '../lib/lighting';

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

it('ignores an unknown light mode and remembers an explicit choice', () => {
  localStorage.setItem('otclient.lightMode','unknown');
  expect(loadLightMode()).toBe('follow');
  saveLightMode('fixed');
  resetBrightnessCache();
  expect(loadLightMode()).toBe('fixed');
});

it('remembers follow mode when the first change is a slider edit', () => {
  saveBrightness(50);
  expect(localStorage.getItem('otclient.lightMode')).toBeNull();
  resetBrightnessCache();
  expect(loadLightMode()).toBe('follow');
});

it('fixed 15% is tinted blue, not neutral grey (field value was #262626)', () => {
  const c = computePlayerAmbient(40, 215, 'fixed', 15);
  expect(c).not.toBe(0x262626);
  expect(c & 255).toBeGreaterThan(c >> 16);
});

it('makes the levels below a little darker, never the own level or one above, and none of them unasked with a fixed light', () => {
  expect([6, 7, 8, 9].map(z => levelTint(z, 7))).toEqual([0xffffff, 0xffffff, 0xcccccc, 0xcccccc]);
  saveLightMode('fixed');
  expect(levelTint(8, 7)).toBe(0xffffff);
  levelsBelow.set(50);
  resetBrightnessCache(); // As after the page is loaded again.
  expect(levelTint(8, 7)).toBe(0x808080);
});

it('shades the rooms a little, at full strength as much as Tibia does, and not unasked with a fixed light', () => {
  expect(roofTint()).toBe(0xcccccc);
  indoorShade.set(100);
  expect(roofTint()).toBe(0x999999);
  indoorShade.set(0);
  expect(roofTint()).toBe(0xffffff);
  localStorage.clear();
  resetBrightnessCache();
  saveLightMode('fixed');
  expect(roofTint()).toBe(0xffffff);
});
