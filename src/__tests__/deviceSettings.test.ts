// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { deviceSetting, metricsForLaunch, resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';

afterEach(() => {
  vi.unstubAllGlobals();
  resetDeviceSettingCache('showMetrics');
  resetDeviceSettingCache('tapToWalk');
  localStorage.clear();
});
it('defaults the readout off, remembers a true value and tolerates corrupt settings', () => {
  expect(deviceSetting('showMetrics')).toBe(false);
  saveDeviceSetting('showMetrics',true);
  resetDeviceSettingCache('showMetrics');
  expect(deviceSetting('showMetrics')).toBe(true);
  localStorage.setItem('jamera.settings.v1.device.showMetrics','not a boolean');
  resetDeviceSettingCache('showMetrics');
  expect(deviceSetting('showMetrics')).toBe(false);
});
it('retains the choice in memory when the device refuses storage', () => {
  vi.stubGlobal('localStorage',{ getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } });
  expect(deviceSetting('showMetrics')).toBe(false);
  saveDeviceSetting('showMetrics',true);
  expect(deviceSetting('showMetrics')).toBe(true);
});

it('lets a launch flag decide for that launch only without saving it', () => {
  expect(metricsForLaunch(null)).toBe(false);
  expect(metricsForLaunch('1')).toBe(true);
  resetDeviceSettingCache('showMetrics');
  expect(metricsForLaunch(null)).toBe(false);
  expect(localStorage.getItem('jamera.settings.v1.device.showMetrics')).toBeNull();

  saveDeviceSetting('showMetrics',true);
  expect(metricsForLaunch('0')).toBe(false);
  resetDeviceSettingCache('showMetrics');
  expect(metricsForLaunch(null)).toBe(true);
  expect(metricsForLaunch('yes')).toBe(true);
});
it('carries both saved tap-to-walk values into the versioned key', () => {
  for (const old of ['true','false']) {
    localStorage.clear();
    resetDeviceSettingCache('tapToWalk');
    localStorage.setItem('jamera.tapToWalk',old);
    expect(deviceSetting('tapToWalk')).toBe(old === 'true');
    expect(localStorage.getItem('jamera.settings.v1.device.tapToWalk')).toBe(old);
  }
});
it('keeps a migrated value for the session when the device refuses writes', () => {
  const stored: Record<string,string> = {'jamera.tapToWalk':'false'};
  vi.stubGlobal('localStorage',{ getItem: (key: string) => stored[key] ?? null, setItem() { throw Error('quota'); } });
  expect(deviceSetting('tapToWalk')).toBe(false);
  saveDeviceSetting('tapToWalk',true);
  expect(deviceSetting('tapToWalk')).toBe(true);
});
