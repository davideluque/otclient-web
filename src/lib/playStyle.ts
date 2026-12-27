/**
 * "How are you playing?": the one place that decides which buttons and hints
 * show. Automatic follows the last input and the device; a fixed choice always
 * wins, also when something else is touched. Only "On a TV" changes the
 * arrangement as well: a phone then shows that of a TV (screenLayout.ts,
 * phoneOnTv.ts). A TV itself has no choice.
 */
import type { Explained, SettingsChoice } from './settingsPane';

export const PLAY_STYLES = ['automatic', 'controller', 'keyboard', 'phone', 'phone-controller', 'tv'] as const;
export type PlayStyle = typeof PLAY_STYLES[number];
const LABELS: Record<PlayStyle, string> = {
  automatic: 'Automatic', controller: 'Controller', keyboard: 'Keyboard and mouse', phone: 'Phone', 'phone-controller': 'Phone with controller', tv: 'On a TV',
};
/** The controller's look and the joystick on the screen; null: whatever is in use. */
const SHOWS: Record<PlayStyle, { pad: boolean | null; joystick: boolean | null }> = {
  automatic: { pad: null, joystick: null },
  controller: { pad: true, joystick: false },
  keyboard: { pad: false, joystick: false },
  phone: { pad: false, joystick: true },
  'phone-controller': { pad: true, joystick: true },
  tv: { pad: true, joystick: false },
};
const KEY = 'jamera.play.style';
const listeners = new Set<() => void>();

function saved(): PlayStyle {
  try { return PLAY_STYLES.find(style => style === localStorage.getItem(KEY)) ?? 'automatic'; } catch { /* Storage is optional. */ }
  return 'automatic';
}
let style = saved();

export const loadPlayStyle = (): PlayStyle => style;
export function savePlayStyle(next: PlayStyle): void {
  style = next;
  try { localStorage.setItem(KEY, next); } catch { /* Session only. */ }
  for (const changed of [...listeners]) changed();
}
/** Tells about a new choice. Returns how to stop. */
export function onPlayStyle(changed: () => void): () => void {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}

/** True or false: the player chose the look with or without a controller. Null: it follows the last input. */
export const fixedPad = (): boolean | null => SHOWS[style].pad;
/** The screen of this device is shown on a TV, and the player holds a controller. */
export const onTv = (): boolean => style === 'tv';
/** The player asked for the joystick: it stays beside the controller's buttons, also in a large window. */
export const ownJoystick = (): boolean => SHOWS[style].joystick === true;
export const showsJoystick = (): boolean => SHOWS[style].joystick ?? window.matchMedia('(pointer: coarse)').matches;

/** Settings → Gameplay, and behind the cog of the login page. */
export function playStyleSetting(visible?: () => boolean): Explained<SettingsChoice> {
  return {
    kind: 'choice', section: 'Gameplay', group: 'Controls', label: 'How are you playing?', defaultValue: 0,
    hint: 'Decides which buttons and hints you see. Automatic shows them for what you used last. On a TV is for a phone that shows its screen on a TV.',
    visible,
    options: PLAY_STYLES.map((name, value) => ({ label: LABELS[name], value })),
    get: () => PLAY_STYLES.indexOf(style),
    set: value => savePlayStyle(PLAY_STYLES[value] ?? 'automatic'),
  };
}
