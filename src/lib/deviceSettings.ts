/** Device-local booleans. Separate keys let tabs change different options independently. */
export const defaults = { tapToWalk: true, fullPace: true, classicControls: false, showMetrics: true, showBusy: false, fillWorld: false, chatLevels: true };
type Setting = keyof typeof defaults;

const cache = new Map<Setting,boolean>();
const storageKey = (setting: Setting) => 'otclient.settings.device.' + setting;

export function saveDeviceSetting(setting: Setting, enabled: boolean): void {
  cache.set(setting, enabled);
  try { localStorage.setItem(storageKey(setting), String(enabled)); } catch { /* Session only. */ }
}

export function deviceSetting(setting: Setting): boolean {
  const cached = cache.get(setting);
  if (cached !== undefined) return cached;
  let value = defaults[setting];
  try {
    const stored = localStorage.getItem(storageKey(setting));
    if (stored === 'true' || stored === 'false') value = stored === 'true';
  } catch { /* Privacy settings can disable storage entirely. */ }
  cache.set(setting, value);
  return value;
}

export function resetDeviceSettingCache(setting: Setting): void { cache.delete(setting); }

/**
 * Whether this launch shows the metrics readout. `metrics=1` or `metrics=0`
 * in the address decides for this launch only and is never saved; without
 * either, the saved Show FPS and ping choice applies (on until somebody switches it off).
 */
export function metricsForLaunch(flag: string | null): boolean {
  if (flag === '1') return true;
  if (flag === '0') return false;
  return deviceSetting('showMetrics');
}
