// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { loadBrightness, resetBrightnessCache, saveBrightness, saveLightMode } from '../lib/lighting';

afterEach(() => {
  localStorage.clear();
  resetBrightnessCache();
});

describe('brightness preference', () => {
  it('starts with 20% brightness at night, and with full brightness when it is fixed', () => {
    // What is kept in Follow mode is how dark a night may get.
    expect(loadBrightness()).toBe(80);
    saveLightMode('fixed');
    expect(loadBrightness()).toBe(100);
    saveLightMode('follow');
    expect(loadBrightness()).toBe(80);
  });

  it('keeps the darkest night for whoever chose it', () => {
    saveBrightness(100);
    resetBrightnessCache();
    expect(loadBrightness()).toBe(100);
  });

  it('round-trips through storage with clamping', () => {
    saveBrightness(60);
    resetBrightnessCache();
    expect(loadBrightness()).toBe(60);

    saveBrightness(140);
    expect(loadBrightness()).toBe(100);
    saveBrightness(-5);
    expect(loadBrightness()).toBe(0);
  });

  it('a stored 0 is a real preference, not a missing key', () => {
    saveBrightness(0);
    resetBrightnessCache();
    expect(loadBrightness()).toBe(0);
  });

  it('ignores garbage in storage', () => {
    localStorage.setItem('otclient.brightness', 'potato');
    expect(loadBrightness()).toBe(80);
  });
});
