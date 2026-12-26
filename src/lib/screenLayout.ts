/**
 * How large the game is drawn on a computer or phone: one choice, for the
 * login page and the game. Small is the plain computer layout. Medium and
 * Large use the big-screen layout of the TV (html.tv-layout). The input in use
 * never changes it. This file holds the saved choices only, so the first load
 * stays small: tv/bigScreen.ts brings the styles when they are first wanted.
 */
import type { Explained, SettingsChoice } from './settingsPane';
import { DEFAULT_SIZE, HOTKEY_SIZE_K, HOTKEY_SIZE_KEY, HUD_SIZE_K, HUD_SIZE_KEY, parseHudSize } from './hudSize';

export const INTERFACE_SIZES = ['small', 'medium', 'large'] as const;
export type InterfaceSize = typeof INTERFACE_SIZES[number];
const SIZE_KEY = 'jamera.display.size';
/** The choice before there were three sizes: "TV size: Always" was saved as `big`. */
const OLD_KEY = 'jamera.display.layout';
/** From here on a window has room for the controller's own layout (the style sheets use the same numbers). */
const ROOMY = { width: 900, height: 500 } as const;

export function loadInterfaceSize(): InterfaceSize {
  try {
    const saved = INTERFACE_SIZES.find(size => size === localStorage.getItem(SIZE_KEY));
    if (saved) return saved;
    if (localStorage.getItem(OLD_KEY) === 'big') return 'large';
  } catch { /* Storage is optional. */ }
  return 'small';
}
export function saveInterfaceSize(size: InterfaceSize): void {
  try { localStorage.setItem(SIZE_KEY, size); } catch { /* Session only. */ }
}

export const isBigScreen = (): boolean => document.documentElement.classList.contains('tv-layout');
/** A controller in use hides the touch and combat bars, except in a small window (controller.css, tv.css). */
export const hidesTouchControls = (): boolean => document.documentElement.classList.contains('pad-input')
  && (isBigScreen() || innerWidth >= ROOMY.width && innerHeight >= ROOMY.height);

/** Settings → Display → Interface size, on a computer. The login page offers the same choice. */
export function interfaceSizeSetting(get: () => InterfaceSize, set: (size: InterfaceSize) => void): Explained<SettingsChoice> {
  return {
    kind: 'choice', section: 'Display', group: 'UI size', label: 'Interface size', defaultValue: 0,
    hint: 'How large the text, bars and buttons are. Large is made for the sofa.',
    options: ['Small', 'Medium', 'Large'].map((label, value) => ({ label, value })),
    get: () => INTERFACE_SIZES.indexOf(get()),
    set: value => set(INTERFACE_SIZES[value] ?? 'small'),
  };
}

/** Somebody chose one of the finer sizes before: they keep them, and can change them. Everybody else has the one choice. */
export function hasFinerSizes(): boolean {
  try { return ['jamera.tv.textSize', HUD_SIZE_KEY, HOTKEY_SIZE_KEY].some(key => localStorage.getItem(key) !== null); } catch { return false; }
}

/** Text and HUD size in the big-screen layout. */
export function bigScreenSizeSettings(visible: () => boolean): Explained<SettingsChoice>[] {
  const root = document.documentElement;
  const key = 'jamera.tv.textSize';
  let size = DEFAULT_SIZE, hudSize = DEFAULT_SIZE, hotkeySize = DEFAULT_SIZE;
  try {
    size = parseHudSize(localStorage.getItem(key));
    hudSize = parseHudSize(localStorage.getItem(HUD_SIZE_KEY));
    hotkeySize = parseHudSize(localStorage.getItem(HOTKEY_SIZE_KEY));
  } catch { /* Storage is optional. */ }
  root.dataset.tvTextSize = String(size);
  // Text and bars only take effect under html.tv-layout (tv.css), so setting them is harmless on a desktop.
  const applyHud = () => {
    root.style.setProperty('--hud-k', String(HUD_SIZE_K[hudSize]));
    root.style.setProperty('--hotkey-k', String(HOTKEY_SIZE_K[hotkeySize]));
    root.dataset.tvHotkeySize = String(hotkeySize);
  };
  applyHud();
  const options = ['Small', 'Medium', 'Large'].map((label, i) => ({ label, value: i + 1 }));
  return [{
    kind: 'choice', section: 'Display', label: 'Text', defaultValue: DEFAULT_SIZE, visible, obvious: true, group: 'UI size',
    options, get: () => size,
    set(value) {
      size = parseHudSize(String(value));
      root.dataset.tvTextSize = String(size);
      try { localStorage.setItem(key, String(size)); } catch { /* Session only. */ }
    },
  }, {
    kind: 'choice', section: 'Display', label: 'Health and mana bars', defaultValue: DEFAULT_SIZE, visible, obvious: true, group: 'UI size',
    options, get: () => hudSize,
    set(value) {
      hudSize = parseHudSize(String(value));
      applyHud();
      try { localStorage.setItem(HUD_SIZE_KEY, String(hudSize)); } catch { /* Session only. */ }
    },
  }, {
    kind: 'choice', section: 'Display', label: 'Hotkey buttons', defaultValue: DEFAULT_SIZE, visible, obvious: true, group: 'UI size',
    options, get: () => hotkeySize,
    set(value) {
      hotkeySize = parseHudSize(String(value));
      applyHud();
      try { localStorage.setItem(HOTKEY_SIZE_KEY, String(hotkeySize)); } catch { /* Session only. */ }
    },
  }];
}
