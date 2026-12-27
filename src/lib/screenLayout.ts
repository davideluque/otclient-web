/**
 * How large the interface is on a computer and a TV: one choice for everything
 * on the screen, on the login page and in the game. It sets one factor (--size,
 * in ui/gamePanel.css), and every part is a multiple of it. The input in use
 * never changes it. This file holds the saved choice only, so the first load
 * stays small: tv/bigScreen.ts brings the styles.
 */
import { onTv } from './playStyle';
import type { Explained, SettingsChoice } from './settingsPane';

export const INTERFACE_SIZES = ['small', 'medium', 'large'] as const;
export type InterfaceSize = typeof INTERFACE_SIZES[number];
export const DEFAULT_INTERFACE_SIZE: InterfaceSize = 'medium';
const SIZE_KEY = 'jamera.display.size';
/** From here on a window has room for the controller's own layout (the style sheets use the same numbers). */
const roomy = window.matchMedia('(min-width:900px) and (min-height:500px)');
const finger = window.matchMedia('(pointer:coarse)');
/** Phones, tablets and very small windows have one view of their own, without a choice of size. A phone that is shown on a TV has that of the TV. */
export const hasSizes = (): boolean => roomy.matches && (onTv() || !finger.matches);
export function onRoomChange(changed: () => void): void {
  for (const query of [roomy, finger]) query.addEventListener?.('change', changed);
}

export function loadInterfaceSize(): InterfaceSize {
  try {
    return INTERFACE_SIZES.find(size => size === localStorage.getItem(SIZE_KEY)) ?? DEFAULT_INTERFACE_SIZE;
  } catch { /* Storage is optional. */ }
  return DEFAULT_INTERFACE_SIZE;
}
export function saveInterfaceSize(size: InterfaceSize): void {
  try { localStorage.setItem(SIZE_KEY, size); } catch { /* Session only. */ }
}

/** On window: the page has changed between the view of a TV or computer and that of a phone. It comes after `resize`. */
export const LAYOUT_EVENT = 'jamera:layout';
export const isBigScreen = (): boolean => document.documentElement.classList.contains('tv-layout');
/** A controller in use hides the touch and combat bars, except in a small window (controller.css, tv.css). */
export const hidesTouchControls = (): boolean => document.documentElement.classList.contains('pad-input')
  && (isBigScreen() || roomy.matches);

/** Settings → Display → Interface size. The login page offers the same choice. */
export function interfaceSizeSetting(get: () => InterfaceSize, set: (size: InterfaceSize) => void, visible = hasSizes): Explained<SettingsChoice> {
  return {
    kind: 'choice', section: 'Display', group: 'UI size', label: 'Interface size', defaultValue: INTERFACE_SIZES.indexOf(DEFAULT_INTERFACE_SIZE),
    hint: 'Everything on the screen together.',
    visible,
    options: ['Small', 'Medium', 'Large'].map((label, value) => ({ label, value })),
    get: () => INTERFACE_SIZES.indexOf(get()),
    set: value => set(INTERFACE_SIZES[value] ?? DEFAULT_INTERFACE_SIZE),
  };
}
