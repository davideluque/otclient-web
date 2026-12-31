const KEY = 'otclient.openWindows';
const names = ['battle', 'skills', 'inventory', 'backpack'] as const;
type WindowName = typeof names[number];

/** They have their places in the columns of a computer (ui/desktopPlan.ts), so there they are open until the player closes one. */
const START: readonly WindowName[] = ['battle', 'inventory', 'backpack'];
let open = new Set<WindowName>(), chosen = false;
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  chosen = Array.isArray(saved);
  if (chosen) for (const name of names) if (saved.includes(name)) open.add(name);
} catch { /* Storage is optional. */ }
const starts = (): boolean => !chosen && typeof document !== 'undefined' && document.documentElement.matches('.computer:not(.pad-input)');

export const wasOpen = (name: WindowName): boolean => starts() ? START.includes(name) : open.has(name);

/** Only the player's choice, never a temporary view or the end of a game. */
export function rememberWindow(name: WindowName, visible: boolean): void {
  if (visible === wasOpen(name)) return;
  if (starts()) open = new Set(START);
  chosen = true;
  if (visible) open.add(name); else open.delete(name);
  try { localStorage.setItem(KEY, JSON.stringify([...open])); } catch { /* Session only. */ }
}
