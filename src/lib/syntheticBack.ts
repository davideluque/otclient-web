/**
 * Escape events the controller's Back fallback dispatches on `document` so
 * surfaces with an Escape listener can close. They mean "go back", never
 * "stop attacking", so the desktop Escape-to-stop shortcut ignores them.
 */
const syntheticBack = new WeakSet<Event>();

export function markSyntheticBack(event: Event): Event {
  syntheticBack.add(event);
  return event;
}

export function isSyntheticBack(event: Event): boolean {
  return syntheticBack.has(event);
}
