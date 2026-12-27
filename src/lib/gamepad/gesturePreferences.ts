import { keyOf, saved as read, validBinding } from './bindings';
import { turnBindings, defaultGestures, gestureNames, type Gesture, type GestureBindings } from './gestures';

function valid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return value === '' || turnBindings.some(turn => turn.id === value) || validBinding(value) !== '';
}
export const gesturesKey = 'jamera.controllerGestures.default';
/** Another tab saved the buttons of this character. */
export const gesturesSavedElsewhere = (changed: string | null, who?: string): boolean => changed === keyOf(gesturesKey, who);
type GestureEdits = Partial<Record<Gesture,Partial<GestureBindings[Gesture]>>>;
export function loadGestures(who?: string): GestureBindings {
  const bindings = defaultGestures();
  try {
    const saved = read(gesturesKey, who) as GestureEdits | null;
    for (const name of gestureNames) {
      const entry = saved?.[name];
      if (valid(entry?.press)) bindings[name].press = entry!.press!;
      if (valid(entry?.hold)) bindings[name].hold = entry!.hold!;
    }
  } catch { /* Keep defaults when storage is unavailable. */ }
  return bindings;
}
/** Only what differs from the defaults, as it is saved. */
export function gestureEdits(bindings: GestureBindings): GestureEdits {
  const defaults = defaultGestures();
  const edits: GestureEdits = {};
  for (const name of gestureNames) {
    for (const edge of ['press','hold'] as const) {
      if (bindings[name][edge] === defaults[name][edge]) continue;
      (edits[name] ??= {})[edge] = bindings[name][edge];
    }
  }
  return edits;
}
export function saveGestures(bindings: GestureBindings, who?: string): void {
  try { localStorage.setItem(keyOf(gesturesKey, who), JSON.stringify(gestureEdits(bindings))); } catch { /* They stay for this session. */ }
}
