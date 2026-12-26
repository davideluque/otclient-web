import { validBinding } from './bindings';
import { turnBindings, defaultGestures, gestureNames, type Gesture, type GestureBindings } from './gestures';

/** Pressing the right stick for the next target was a setting, with buttons of its own. Who had it on keeps those buttons, as own choices in Hotkeys. */
const classicKey = 'jamera.classicSticks';
function valid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return value === '' || turnBindings.some(turn => turn.id === value) || validBinding(value) !== '';
}
const key = 'jamera.controllerGestures.default', oldKey = 'jamera.controllerGestures.classic', beforeKey = key + '.before';
/** Another tab saved the buttons. */
export const gesturesSavedElsewhere = (changed: string | null): boolean => changed === key;
export function loadGestures(): GestureBindings {
  let classic = false;
  try { classic = localStorage.getItem(classicKey) === '1'; } catch { /* Then nothing was saved. */ }
  const bindings = read(classic);
  if (classic) {
    // The buttons of the other way were not in use, but a player made them: they stay beside it, as they were the first
    // time. Only when all of it is saved is the setting gone; otherwise the next start does it again.
    try {
      if (localStorage.getItem(beforeKey) === null) localStorage.setItem(beforeKey, localStorage.getItem(key) ?? '{}');
      if (saveGestures(bindings)) localStorage.removeItem(classicKey);
    } catch { /* Nothing was changed. */ }
  }
  return bindings;
}
function read(classic: boolean): GestureBindings {
  const bindings = defaultGestures(classic);
  try {
    const saved = JSON.parse(localStorage.getItem(classic ? oldKey : key) ?? 'null');
    for (const name of gestureNames) {
      const entry = saved?.[name];
      if (valid(entry?.press)) bindings[name].press = entry.press;
      if (valid(entry?.hold)) bindings[name].hold = entry.hold;
    }
  } catch { /* Keep defaults when storage is unavailable. */ }
  return bindings;
}
/** Saved for buttons this version does not know, such as a tap on L1 (#811, gone since #987): stays as it was, so a later version can move it. */
function unknownSaved(text: string | null): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(text ?? 'null');
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([name]) => !(gestureNames as readonly string[]).includes(name)));
  } catch { return {}; }
}
/** False when they could not be saved: they stay for this session. */
export function saveGestures(bindings: GestureBindings): boolean {
  const defaults = defaultGestures(false);
  const edits: Partial<Record<Gesture,Partial<GestureBindings[Gesture]>>> = {};
  for (const name of gestureNames) {
    for (const edge of ['press','hold'] as const) {
      if (bindings[name][edge] === defaults[name][edge]) continue;
      (edits[name] ??= {})[edge] = bindings[name][edge];
    }
  }
  try {
    localStorage.setItem(key, JSON.stringify({ ...unknownSaved(localStorage.getItem(key)), ...edits }));
    return true;
  } catch { return false; }
}
