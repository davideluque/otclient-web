import { chunkKey } from '../exploredMap';
import { Ground, planLongRoute, planRoute, type MapGoal, type MapPoint } from '../mapRoute';
import type { GameWorld } from '../GameWorld';
import type { WalkDirection, WirePosition } from '../net/common/types';

/** One autowalk packet holds this many steps. */
const LEG = 255;
/** Longer than a slow step: standing still this long means the server dropped the route. */
const STUCK_MS = 1600;
/** With someone in the only way, this long before the next try. */
const WAIT_MS = 400;
const MAX_TRIES = 4;
const LOOK_MS = 60;
/** A step of the route before this one can arrive late, and the server then walks one too far. */
const SETTLE_MS = 700;
/** How far from a wall that was picked a free tile may be. */
const NEARBY = 2;
/** Back to the way over at most this many of its next tiles, which keeps the search short. */
const REJOIN = 30;
const REJOIN_VISITED = 20_000;
/** Each round brings back the next stored parts of the map the search ran into. */
const MAX_ROUNDS = 16;

export interface MapWalkHost {
  world: GameWorld;
  ground(x: number, y: number, z: number): Ground;
  seen(x: number, y: number, z: number): boolean;
  /** False while a remembered part of the map is still in storage. */
  ready(key: number): boolean;
  load(keys: readonly number[]): Promise<void>;
  /** Keeps the remembered map in memory for a way around. */
  hold(on: boolean): void;
  /** Replaces whatever route the server walks. */
  send(route: WalkDirection[]): void;
  /** Drops what is left of the server's route. */
  halt(): void;
  /** The walk ended early without the player's doing. */
  gaveUp(message: string): void;
}

/**
 * Walks to a tile picked on the large map (#777), over what the player
 * remembers. The server walks each leg; this sends the next one, checks that
 * the player is still on the way, and finds another one around whoever stands
 * there. Whoever moves the player by hand or stops them calls `stop`.
 *
 * Both servers go on with the rest of a route after a step they refused, from
 * the wrong tile. Their stop command may first take one more step; only a new
 * route takes the old one's place at once.
 */
export function createMapWalk(host: MapWalkHost) {
  const { world } = host;
  /** Every tile still to walk when the last route was sent, and how far the player is. */
  let path: MapPoint[] = [], done = 0, legEnd = 0;
  let goal: WirePosition | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let movedAt = 0, tries = 0, waitUntil = 0;
  /** This route took the place of one the server was walking. */
  let replaced = false;
  /** Counts searches, so that one the player no longer wants ends quietly. */
  let search = 0;
  /** Tiles the server refused, and how often: twice means a wall the map does not know. */
  const refusals = new Map<string, number>();
  const place = (p: MapPoint) => p.x + ':' + p.y;
  const self = (): MapPoint => ({ x: world.playerX, y: world.playerY });
  const same = (a: MapPoint, b: MapPoint) => a.x === b.x && a.y === b.y;
  /** Where the player stood when the last way was planned. */
  let start: MapPoint = self();

  /** Ends the walk, not a search for the next one. */
  function end(): void {
    if (!goal) return;
    goal = null;
    clearInterval(timer);
    refusals.clear();
    host.hold(false);
  }

  function stop(): void { search++; end(); }
  /** Ends the walk where the server's route would lead somewhere else. */
  function abandon(): void { end(); host.halt(); }

  /** The remembered ground; `known` gets every part of the map asked about, with whether it was read. */
  function groundTo(to: WirePosition, aroundCreatures: boolean) {
    const known = new Map<number, boolean>();
    const seen = { known, creatures: false };
    const ground = (x: number, y: number): Ground => {
      const key = chunkKey(x, y, to.z);
      if (!known.has(key)) known.set(key, host.ready(key));
      if ((refusals.get(x + ':' + y) ?? 0) > 1) return Ground.Blocked;
      if (aroundCreatures && !(x === to.x && y === to.y)
        && world.getTile(x, y, to.z)?.creatures.some(creature => creature.id !== world.playerCreatureId)) {
        seen.creatures = true;
        return Ground.Blocked;
      }
      return host.ground(x, y, to.z);
    };
    return { ground, seen };
  }
  /** The tile itself, or around a wall that was picked the free ones, nearest first: a stick does not aim to the tile. */
  function goalsNear(to: WirePosition): MapGoal[] {
    if (host.ground(to.x, to.y, to.z) !== Ground.Blocked) return [to];
    const near: { x: number; y: number; rank: number }[] = [];
    for (let dx = -NEARBY; dx <= NEARBY; dx++) for (let dy = -NEARBY; dy <= NEARBY; dy++) {
      // Stairs only take a player who picked them.
      if (host.ground(to.x + dx, to.y + dy, to.z) === Ground.Free) near.push({ x: to.x + dx, y: to.y + dy, rank: dx * dx + dy * dy });
    }
    return near.sort((a, b) => a.rank - b.rank);
  }

  function sendLeg(steps = LEG): void {
    let from = self();
    legEnd = Math.min(path.length, done + steps);
    movedAt = performance.now();
    host.send(path.slice(done, legEnd).map((to): WalkDirection => {
      const direction = to.y < from.y ? 0 : to.x > from.x ? 1 : to.y > from.y ? 2 : 3;
      from = to;
      return direction;
    }));
  }
  /** From where the player stands back to the way, as far along as a short search finds. */
  function rejoin(to: WirePosition, aroundCreatures: boolean): MapPoint[] | null {
    const goals = path.slice(done, done + REJOIN).reverse();
    if (!goals.length) return null;
    const route = planRoute(groundTo(to, aroundCreatures).ground, self(), goals[0], goals, REJOIN_VISITED);
    if (!route) return null;
    const joined = route.length ? route[route.length - 1] : self();
    return [...route, ...path.slice(path.findIndex((tile, i) => i >= done && same(tile, joined)) + 1)];
  }
  function again(): void {
    if (!goal) return;
    let route = rejoin(goal, true);
    const inTheWay = !route;
    if (inTheWay) route = rejoin(goal, false);
    if (++tries > MAX_TRIES || !route) {
      abandon();
      host.gaveUp('Something is in the way.');
      return;
    }
    path = route;
    done = 0;
    if (!path.length) { end(); return; }
    replaced = true;
    waitUntil = inTheWay ? performance.now() + WAIT_MS : 0;
    sendLeg(inTheWay ? 1 : LEG);
  }
  function look(): void {
    if (!goal) return;
    if (world.playerZ !== goal.z) { abandon(); return; }
    const here = self(), now = performance.now();
    if (done === 0 || !same(here, path[done - 1])) {
      let at = -1;
      // Anywhere on what was sent: a page that slept wakes up far along the way.
      for (let i = done; i < legEnd; i++) if (same(here, path[i])) at = i;
      if (at >= 0) { done = at + 1; movedAt = now; tries = 0; waitUntil = 0; }
      // Neither where the walk started nor on the way: a step of the old route, or a push.
      else if (done > 0 || !same(here, start)) {
        done = Math.min(done, path.length - 1);
        start = here;
        again();
        return;
      }
    }
    if (done >= path.length) { if (!replaced || now - movedAt >= SETTLE_MS) end(); return; }
    if (waitUntil) { if (now >= waitUntil) { start = here; again(); } return; }
    if (done >= legEnd) { sendLeg(); return; }
    if (now - movedAt >= STUCK_MS) { start = here; again(); }
  }
  return {
    get active() { return goal !== null; },
    /**
     * Starts walking. Says why not, or null when on the way or no longer
     * wanted. Until there is a new way, a walk already going on continues.
     */
    async start(to: WirePosition): Promise<string | null> {
      const mine = ++search, wanted = () => mine === search;
      for (let round = 0; ; round++) {
        if (to.z !== world.playerZ) return 'That is on another floor.';
        const key = chunkKey(to.x, to.y, to.z);
        if (!host.ready(key) && round < MAX_ROUNDS) {
          await host.load([key]);
          if (!wanted()) return null;
          continue;
        }
        if (!host.seen(to.x, to.y, to.z)) return 'You have not been there yet.';
        const from = self();
        let { ground, seen } = groundTo(to, true);
        let route = await planLongRoute(ground, from, to, goalsNear(to), wanted);
        if (!route && seen.creatures && wanted()) {
          ({ ground, seen } = groundTo(to, false));
          route = await planLongRoute(ground, from, to, goalsNear(to), wanted);
        }
        if (!wanted()) return null;
        // Until a part is read, its colours only suggest where one can walk.
        const asked = route ? new Set(route.map(tile => chunkKey(tile.x, tile.y, to.z))) : seen.known.keys();
        const missing = [...asked].filter(part => seen.known.get(part) === false);
        if (missing.length && round < MAX_ROUNDS) {
          await host.load(missing);
          if (!wanted()) return null;
          continue;
        }
        if (!route) return 'There is no way there.';
        if (to.z !== world.playerZ) return 'That is on another floor.';
        if (!route.length) return 'You are already here.';
        replaced = goal !== null;
        end();
        host.hold(true);
        goal = { ...to };
        path = route;
        done = tries = waitUntil = 0;
        start = self();
        timer = setInterval(look, LOOK_MS);
        // The last walk may have gone on during the search.
        if (same(start, from)) sendLeg(); else again();
        return null;
      }
    },
    /** Ends a search that has not found its way yet, not a walk. */
    forgetSearch(): void { search++; },
    /** The server refused a step, for example because someone stepped in front. */
    refused(): void {
      if (!goal) return;
      if (world.playerZ !== goal.z) { abandon(); return; }
      if (waitUntil) return;
      const here = self();
      const at = path.findIndex((tile, i) => i >= done && same(tile, here));
      if (at >= 0) done = at + 1;
      const next = path[done];
      if (next) refusals.set(place(next), (refusals.get(place(next)) ?? 0) + 1);
      start = here;
      again();
    },
    stop,
  };
}
