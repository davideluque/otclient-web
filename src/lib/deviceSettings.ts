/** Device-local booleans. Separate keys let tabs change different options independently. */
export const defaults = { tapToWalk: true, classicControls: false, showMetrics: false, showBusy: false };
type Setting = keyof typeof defaults;

const legacyKeys: Partial<Record<Setting,string>> = { tapToWalk: 'jamera.tapToWalk' };
const cache = new Map<Setting,boolean>();
const storageKey = (setting: Setting) => 'jamera.settings.v1.device.' + setting;

export function saveDeviceSetting(setting: Setting, enabled: boolean): void {
  cache.set(setting, enabled);
  try { localStorage.setItem(storageKey(setting), String(enabled)); } catch { /* Session only. */ }
}

export function deviceSetting(setting: Setting): boolean {
  const cached = cache.get(setting);
  if (cached !== undefined) return cached;
  let value = defaults[setting];
  try {
    let stored = localStorage.getItem(storageKey(setting));
    const legacy = legacyKeys[setting];
    if (stored === null && legacy) {
      stored = localStorage.getItem(legacy);
      if (stored === 'true' || stored === 'false') saveDeviceSetting(setting, stored === 'true');
    }
    if (stored === 'true' || stored === 'false') value = stored === 'true';
  } catch { /* Privacy settings can disable storage entirely. */ }
  cache.set(setting, value);
  return value;
}

export function resetDeviceSettingCache(setting: Setting): void { cache.delete(setting); }

/**
 * Whether this launch shows the metrics readout. `metrics=1` or `metrics=0`
 * in the address decides for this launch only and is never saved; without
 * either, the saved Show FPS and ping choice applies (off on a new device).
 */
export function metricsForLaunch(flag: string | null): boolean {
  if (flag === '1') return true;
  if (flag === '0') return false;
  return deviceSetting('showMetrics');
}
