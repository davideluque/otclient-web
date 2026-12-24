/** What the player remembers about a tile. A tile that changes the floor can end a walk but not lie on its way. */
export const Ground = { Free: 0, Blocked: 1, ChangesFloor: 2 } as const;
export type Ground = typeof Ground[keyof typeof Ground];
export interface MapPoint { x: number; y: number }
type GroundAt = (x: number, y: number) => Ground;

/** Enough for a walk across several towns; a search without a way ends here on a TV before anyone wonders. */
const MAX_VISITED = 150_000;
/** Goals of the same rank are as good: the shorter way decides. */
export interface MapGoal extends MapPoint { rank?: number }
/** With one acceptable goal reached, how much longer to look for a better one. */
const EXTRA_VISITED = 3000;
/** The part of a frame a long search may take. */
const SLICE_MS = 5;
const SIDE = 65536;
const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/**
 * The shortest way over remembered ground, one tile at a time without
 * diagonals, first step first. Null when there is none, [] when already there.
 * `goals`: tiles that will do, all close to `to`: best first, or by `rank` where several are as good.
 */
export function planRoute(ground: GroundAt, from: MapPoint, to: MapPoint, goals: readonly MapGoal[] = [to], most = MAX_VISITED): MapPoint[] | null {
  const work = search(ground, from, to, goals, most);
  for (;;) { const step = work.next(); if (step.done) return step.value; }
}
/** The same for a long way, in slices, so that the game goes on meanwhile. Null too once nobody wants it any more. */
export async function planLongRoute(ground: GroundAt, from: MapPoint, to: MapPoint, goals: readonly MapGoal[], wanted: () => boolean): Promise<MapPoint[] | null> {
  const work = search(ground, from, to, goals, MAX_VISITED);
  for (let since = performance.now(); ;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - since < SLICE_MS) continue;
    await new Promise(resolve => setTimeout(resolve));
    if (!wanted()) return null;
    since = performance.now();
  }
}

function* search(ground: GroundAt, from: MapPoint, to: MapPoint, goals: readonly MapGoal[], most: number): Generator<void, MapPoint[] | null> {
  const start = from.y * SIDE + from.x;
  const rank = new Map<number, number>();
  for (const goal of goals) if (ground(goal.x, goal.y) !== Ground.Blocked) rank.set(goal.y * SIDE + goal.x, goal.rank ?? rank.size);
  if (!rank.size) return null;
  const top = Math.min(...rank.values());
  let best: number | null = null, limit = most;
  const routeTo = (goal: number): MapPoint[] => {
    const route: MapPoint[] = [];
    for (let key = goal; key !== start; key = cameFrom.get(key) as number) route.push({ x: key % SIDE, y: Math.floor(key / SIDE) });
    return route.reverse();
  };
  const cameFrom = new Map<number, number>([[start, start]]);
  const cost = new Map<number, number>([[start, 0]]);
  const distance = (x: number, y: number) => Math.abs(x - to.x) + Math.abs(y - to.y);
  // Every step changes the estimate by 0 or 2, so two lists take the place of a sorted one:
  // the tiles that are as good as the best so far, and those a detour further.
  let near = [start], far: number[] = [];
  const done = new Set<number>();
  while (near.length || far.length) {
    if (!near.length) { near = far.reverse(); far = []; }
    const at = near.pop() as number;
    if (done.has(at)) continue;
    done.add(at);
    const x = at % SIDE, y = Math.floor(at / SIDE), place = rank.get(at);
    if (place !== undefined) {
      if (best === null || place < (rank.get(best) as number)) best = at;
      if (place === top) return routeTo(at);
      limit = Math.min(limit, done.size + EXTRA_VISITED);
      if (at !== start && ground(x, y) === Ground.ChangesFloor) continue;
    }
    if (done.size > limit) break;
    if (done.size % 256 === 0) yield;
    const next = (cost.get(at) as number) + 1;
    for (const [dx, dy] of STEPS) {
      const nx = x + dx, ny = y + dy, key = ny * SIDE + nx;
      if (nx < 0 || ny < 0 || nx >= SIDE || ny >= SIDE || done.has(key)) continue;
      if (next >= (cost.get(key) ?? Infinity)) continue;
      const kind = ground(nx, ny);
      if (kind === Ground.Blocked || kind === Ground.ChangesFloor && !rank.has(key)) continue;
      cost.set(key, next);
      cameFrom.set(key, at);
      (distance(nx, ny) < distance(x, y) ? near : far).push(key);
    }
  }
  return best === null ? null : routeTo(best);
}
