import { validBinding } from './bindings';
import { turnBindings, defaultGestures, gestureNames, type Gesture, type GestureBindings } from './gestures';

function valid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return value === '' || turnBindings.some(turn => turn.id === value) || validBinding(value) !== '';
}
const key = 'otclient.controllerGestures.default';
/** Another tab saved the buttons. */
export const gesturesSavedElsewhere = (changed: string | null): boolean => changed === key;
export function loadGestures(): GestureBindings {
  const bindings = defaultGestures();
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return bindings;
    for (const name of gestureNames) {
      const entry = saved[name];
      if (valid(entry?.press)) bindings[name].press = entry.press;
      if (valid(entry?.hold)) bindings[name].hold = entry.hold;
    }
  } catch { /* Keep defaults when storage is unavailable. */ }
  return bindings;
}
export function saveGestures(bindings: GestureBindings): void {
  const defaults = defaultGestures();
  const edits: Partial<Record<Gesture,Partial<GestureBindings[Gesture]>>> = {};
  for (const name of gestureNames) {
    for (const edge of ['press','hold'] as const) {
      if (bindings[name][edge] === defaults[name][edge]) continue;
      (edits[name] ??= {})[edge] = bindings[name][edge];
    }
  }
  try { localStorage.setItem(key, JSON.stringify(edits)); } catch { /* Session only. */ }
}
