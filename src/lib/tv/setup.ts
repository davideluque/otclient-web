import type { Explained, SettingsChoice } from '../settingsPane';
import { bigScreenSizeSettings } from '../screenLayout';
import { mountBigScreen } from './bigScreen';

/** Running on a TV: the big-screen layout plus what only a TV needs, the 5% overscan margins. */
export function configureTV(): Explained<SettingsChoice>[] {
  const settings = bigScreenSizeSettings(() => true);
  mountBigScreen(true);
  const resize = () => {
    const style = document.documentElement.style;
    for (const side of ['top','bottom']) style.setProperty('--game-inset-' + side, Math.round(innerHeight * .05) + 'px');
    for (const side of ['left','right']) style.setProperty('--game-inset-' + side, Math.round(innerWidth * .05) + 'px');
  };
  resize();
  window.addEventListener('resize', resize);
  return settings;
}
