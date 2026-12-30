const KEY = 'otclient.openWindows';
const names = ['battle', 'skills', 'inventory', 'backpack'] as const;
type WindowName = typeof names[number];

const open = new Set<WindowName>();
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  if (Array.isArray(saved)) for (const name of names) if (saved.includes(name)) open.add(name);
} catch { /* Storage is optional. */ }

export const wasOpen = (name: WindowName): boolean => open.has(name);

/** Only the player's choice, never a temporary view or the end of a game. */
export function rememberWindow(name: WindowName, visible: boolean): void {
  if (visible === open.has(name)) return;
  if (visible) open.add(name); else open.delete(name);
  try { localStorage.setItem(KEY, JSON.stringify([...open])); } catch { /* Session only. */ }
}
