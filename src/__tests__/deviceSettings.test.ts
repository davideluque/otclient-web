// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { deviceSetting, resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';

afterEach(() => {
  vi.unstubAllGlobals();
  resetDeviceSettingCache('showMetrics');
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
