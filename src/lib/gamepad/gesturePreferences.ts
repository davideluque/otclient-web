import { spellByWords } from '../spells';
import { namedAction } from './actions';
import { turnBindings, defaultGestures, gestureLabels, type Gesture, type GestureBindings } from './gestures';

const classicKey = 'jamera.classicSticks';
export function getClassicSticks(): boolean {
  try { return localStorage.getItem(classicKey) === '1'; } catch { return false; }
}
export function setClassicSticks(on: boolean): void {
  try { localStorage.setItem(classicKey, on ? '1' : '0'); } catch { /* Session state is held by the controller. */ }
}
function valid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const spell = spellByWords(value);
  return value === '' || turnBindings.some(turn => turn.id === value) || !!namedAction(value) || !!spell && !spell.parameter;
}
function key(classic: boolean): string { return 'jamera.controllerGestures.' + (classic ? 'classic' : 'default'); }
export function loadGestures(classic: boolean): GestureBindings {
  const bindings = defaultGestures(classic);
  try {
    const saved = JSON.parse(localStorage.getItem(key(classic)) ?? 'null');
    for (const name of Object.keys(gestureLabels) as Gesture[]) {
      const entry = saved?.[name];
      if (valid(entry?.press)) bindings[name].press = entry.press;
      if (valid(entry?.hold)) bindings[name].hold = entry.hold;
    }
  } catch { /* Keep defaults when storage is unavailable. */ }
  return bindings;
}
export function saveGestures(classic: boolean, bindings: GestureBindings): void {
  const defaults = defaultGestures(classic);
  const edits: Partial<Record<Gesture,Partial<GestureBindings[Gesture]>>> = {};
  for (const name of Object.keys(gestureLabels) as Gesture[]) {
    for (const edge of ['press','hold'] as const) {
      if (bindings[name][edge] === defaults[name][edge]) continue;
      (edits[name] ??= {})[edge] = bindings[name][edge];
    }
  }
  try { localStorage.setItem(key(classic), JSON.stringify(edits)); } catch { /* Keep edits in this session. */ }
}
