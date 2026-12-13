import { deviceSetting, resetDeviceSettingCache, saveDeviceSetting } from '../deviceSettings';

export const loadTapToWalk = () => deviceSetting('tapToWalk');
export const saveTapToWalk = (enabled: boolean) => saveDeviceSetting('tapToWalk',enabled);
export const resetTapToWalkCache = () => resetDeviceSettingCache('tapToWalk');
