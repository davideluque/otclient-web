import { isBigScreen } from './screenLayout';
import { shownPlan } from './ui/desktopPlan';
import type { Explained, SettingsChoice } from './settingsPane';

const KEY = 'otclient.battle.side';

/** Settings → Display → Battle list: under the map, or under the bars at the left (#897). Placed by tv.css. */
export function battleSideSetting(): Explained<SettingsChoice> {
  let left = false;
  try { left = localStorage.getItem(KEY) === 'left'; } catch { /* Storage is optional. */ }
  const show = () => document.documentElement.classList.toggle('battle-left', left);
  show();
  return {
    kind: 'choice', section: 'Display', group: 'Map and chat', label: 'Battle list', defaultValue: 0, visible: () => isBigScreen() && !shownPlan(), obvious: true,
    hint: 'While Skills is open at the left, the list is under the map.',
    options: [{ value: 0, label: 'Right, under the map' }, { value: 1, label: 'Left' }],
    get: () => left ? 1 : 0,
    set(value) {
      left = value === 1;
      show();
      try { localStorage.setItem(KEY, left ? 'left' : 'right'); } catch { /* Session only. */ }
    },
  };
}
