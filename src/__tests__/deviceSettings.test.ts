// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { deviceSetting, metricsForLaunch, resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';

afterEach(() => {
  vi.unstubAllGlobals();
  resetDeviceSettingCache('showMetrics');
  localStorage.clear();
});
it('shows the readout from the start, remembers that it was switched off and tolerates corrupt settings', () => {
  expect(deviceSetting('showMetrics')).toBe(true);
  saveDeviceSetting('showMetrics',false);
  resetDeviceSettingCache('showMetrics');
  expect(deviceSetting('showMetrics')).toBe(false);
  localStorage.setItem('otclient.settings.device.showMetrics','not a boolean');
  resetDeviceSettingCache('showMetrics');
  expect(deviceSetting('showMetrics')).toBe(true);
});
it('retains the choice in memory when the device refuses storage', () => {
  vi.stubGlobal('localStorage',{ getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } });
  expect(deviceSetting('showMetrics')).toBe(true);
  saveDeviceSetting('showMetrics',false);
  expect(deviceSetting('showMetrics')).toBe(false);
});

it('lets a launch flag decide for that launch only without saving it', () => {
  expect(metricsForLaunch(null)).toBe(true);
  expect(metricsForLaunch('0')).toBe(false);
  resetDeviceSettingCache('showMetrics');
  expect(metricsForLaunch(null)).toBe(true);
  expect(localStorage.getItem('otclient.settings.device.showMetrics')).toBeNull();

  saveDeviceSetting('showMetrics',false);
  expect(metricsForLaunch('1')).toBe(true);
  resetDeviceSettingCache('showMetrics');
  expect(metricsForLaunch(null)).toBe(false);
  expect(metricsForLaunch('yes')).toBe(false);
});
