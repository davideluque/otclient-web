/**
 * The big-screen layout (#707): the TV look, on a TV or on a computer.
 * Kept apart from what only a TV needs (5% margins, standby handling and
 * the LG remote's keys, in tv/). This file holds the saved choices only,
 * so the first load stays small: tv/bigScreen.ts brings the styles when
 * the layout is first wanted.
 */
import type { Explained, SettingsChoice } from './settingsPane';
import { HUD_SIZE_K, HUD_SIZE_KEY, parseHudSize, type HudSize } from './hudSize';

export type LayoutChoice = 'auto' | 'big' | 'desktop';
const LAYOUT_KEY = 'jamera.display.layout';
const layoutValues: readonly LayoutChoice[] = ['auto', 'big', 'desktop'];
/** The smallest computer window that switches to the big-screen layout on its own. */
export const BIG_SCREEN_MIN = { width: 1200, height: 650 } as const;

export function loadLayoutChoice(): LayoutChoice {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved === 'big' || saved === 'desktop') return saved;
  } catch { /* Storage is optional. */ }
  return 'auto';
}
export function saveLayoutChoice(choice: LayoutChoice): void {
  try { localStorage.setItem(LAYOUT_KEY, choice); } catch { /* Session only. */ }
}

/** Whether a computer window shows the big-screen layout. A TV always does. */
export function wantsBigScreen(choice: LayoutChoice, padInput: boolean, width: number, height: number): boolean {
  if (choice !== 'auto') return choice === 'big';
  return padInput && width >= BIG_SCREEN_MIN.width && height >= BIG_SCREEN_MIN.height;
}

export const isBigScreen = (): boolean => document.documentElement.classList.contains('tv-layout');
/** The big-screen layout with the controller in use hides the touch and combat bars (tv.css). */
export const hidesTouchControls = (): boolean => isBigScreen() && document.documentElement.classList.contains('pad-input');

/** Settings → Display → Screen layout, on a computer. */
export function layoutSetting(changed: (choice: LayoutChoice) => void): Explained<SettingsChoice> {
  return {
    kind: 'choice', section: 'Display', label: 'Screen layout', defaultValue: 0,
    hint: 'Automatic uses the big-screen layout while a controller is in use and the window is large.',
    options: [{ value: 0, label: 'Automatic' }, { value: 1, label: 'Big screen' }, { value: 2, label: 'Desktop' }],
    get: () => layoutValues.indexOf(loadLayoutChoice()),
    set(value) {
      const choice = layoutValues[value] ?? 'auto';
      saveLayoutChoice(choice);
      changed(choice);
    },
  };
}

/** Text and HUD size in the big-screen layout. Shown only while it is on. */
export function bigScreenSizeSettings(visible: () => boolean = isBigScreen): Explained<SettingsChoice>[] {
  const root = document.documentElement;
  const key = 'jamera.tv.textSize';
  let size = 2;
  try {
    const saved = localStorage.getItem(key);
    if (saved === '1' || saved === '3') size = Number(saved);
  } catch { /* Storage is optional. */ }
  root.dataset.tvTextSize = String(size);
  let hudSize: HudSize = 2;
  try { hudSize = parseHudSize(localStorage.getItem(HUD_SIZE_KEY)); } catch { /* Storage is optional. */ }
  // Both only take effect under html.tv-layout (tv.css), so setting them is harmless on a desktop.
  const applyHud = () => root.style.setProperty('--hud-k', String(HUD_SIZE_K[hudSize]));
  applyHud();
  const options = ['Small', 'Medium', 'Large'].map((label, i) => ({ label, value: i + 1 }));
  return [{
    kind: 'choice', section: 'Display', label: 'Text size', defaultValue: 2, visible, obvious: true,
    options, get: () => size,
    set(value) {
      size = value;
      root.dataset.tvTextSize = String(size);
      try { localStorage.setItem(key, String(size)); } catch { /* Session only. */ }
    },
  }, {
    kind: 'choice', section: 'Display', label: 'Health and mana bars', defaultValue: 2, visible, obvious: true,
    options, get: () => hudSize,
    set(value) {
      hudSize = parseHudSize(String(value));
      applyHud();
      try { localStorage.setItem(HUD_SIZE_KEY, String(hudSize)); } catch { /* Session only. */ }
    },
  }];
}
