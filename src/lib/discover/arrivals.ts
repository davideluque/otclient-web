import type { Discover, Point } from './state';

const LOOK_MS = 250;
/** The first seconds after a login belong to the game itself. */
const FIRST_MS = 3000;
const TRIES = 3;

/** Finds out by itself that the character has come to a place: the server is asked once each time, and decides. */
export function watchArrivals(state: Discover, place: () => { x: number; y: number; z: number },
  found: (point: Point, call?: string) => void, spanish: () => boolean): () => void {
  let offered = 0, tries = 0;
  const asked = new Set<string>();
  state.found = found;
  const timer = setInterval(() => {
    // An open page loads and asks for itself.
    if (!state.offered || state.busy || state.changed) return;
    offered ||= performance.now();
    if (!state.points.size) {
      if (tries < TRIES && performance.now() - offered >= FIRST_MS) { tries++; state.load(spanish()); }
      return;
    }
    const at = place();
    for (const point of state.points.values()) {
      const reach = point.tiles ?? (point.kind === 'quest' ? 3 : 1);
      if (point.z !== at.z || Math.abs(point.x - at.x) > reach || Math.abs(point.y - at.y) > reach) asked.delete(point.id);
      else if (!point.been && (!asked.has(point.id) || state.postponed === point.id)) {
        asked.add(point.id);
        state.visit(point.id);
        return;
      }
    }
  }, LOOK_MS);
  return () => clearInterval(timer);
}
