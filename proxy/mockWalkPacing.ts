export type MockDirection = 'north' | 'east' | 'south' | 'west'
  | 'northeast' | 'southeast' | 'southwest' | 'northwest';

const isDiagonal = (direction: MockDirection): boolean => direction.length > 5;

export interface MockWalkerOptions {
  /** Drop the 50 ms scheduler floor and let 0x69/0xBE clear a queued move (a fixed server). */
  preciseDeadlines?: boolean;
  /** Each executed step's charged duration (e2e records it). */
  onCharged?: (ms: number) => void;
  /** The destination of this move is blocked: the move fails with 0xB5. */
  blocked?: (direction: MockDirection) => boolean;
  /** The server sent 0xB5 (sendCancelWalk). It names no move. */
  onCancel?: () => void;
}

// Jamera's walk pacing for one player, from the 7.6 source:
// - Game::playerMove first calls stopWalk(). With a route (autowalk) still
//   listed, that charges one more step (extraStepDuration) and aborts the
//   route, which sends 0xB5 (onWalkAborted) although the manual move goes on.
// - A move arriving while the step runs is queued: one replaceable task per
//   player (Player::setNextWalkTask silently drops the older one). The task
//   waits the remainder (1.5× for a diagonal, getWalkDelay), at least the
//   scheduler's 50 ms, and rechecks the delay when it runs.
// - The running step's end is recomputed from the current speed and ground
//   on every check (getSleepTicks), so a haste or slow lands mid-step. The
//   ground is the tile the player stands on, i.e. the tile entered.
// - A diagonal or a floor change costs the step twice (lastStepCost = 2).
// - A move into a blocked tile fails with 0xB5 and no step (lastStep stays).
// - A route steps on its own event: from rest at once (a server without that
//   change waits a full step), each failure sends 0xB5 and the route goes on.
// - A teleport counts as a step for timing (onCreatureMove sets lastStep).
export function createMockWalker(execute: (direction: MockDirection, at: number) => void, occupiedTileDuration: () => number,
  options: MockWalkerOptions = {},
) {
  let lastStepAt = -Infinity;
  let lastCost = 1;
  let extra = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let route: MockDirection[] = [];
  let routeTimer: ReturnType<typeof setTimeout> | undefined;

  const stepDuration = (): number => occupiedTileDuration() * lastCost;
  const sleepTicks = (now: number): number => lastStepAt + stepDuration() + extra - now;

  function move(direction: MockDirection, now: number): void {
    if (options.blocked?.(direction)) {
      options.onCancel?.();
      return;
    }
    execute(direction, now);
    lastStepAt = now;
    lastCost = isDiagonal(direction) ? 2 : 1;
    extra = 0;
    options.onCharged?.(stepDuration());
  }

  // Creature::stopEventWalk: a listed route ends with 0xB5 (onWalkAborted).
  function abortRoute(): void {
    if (route.length === 0) return;
    clearTimeout(routeTimer);
    routeTimer = undefined;
    route = [];
    options.onCancel?.();
  }

  // Player::stopWalk: a listed route also charges one more step.
  function stopRoute(): void {
    if (route.length > 0) extra = stepDuration();
    abortRoute();
  }

  function request(direction: MockDirection): void {
    const now = performance.now();
    stopRoute();
    const remaining = sleepTicks(now);
    if (remaining > 0) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        request(direction);
      }, Math.max(options.preciseDeadlines ? 0 : 50, Math.ceil(remaining * (isDiagonal(direction) ? 1.5 : 1))));
      return;
    }
    move(direction, now);
  }

  function scheduleRoute(atRest = stepDuration()): void {
    const sleep = sleepTicks(performance.now());
    routeTimer = setTimeout(routeStep, sleep > 0 ? Math.max(50, sleep) : atRest);
  }

  function routeStep(): void {
    routeTimer = undefined;
    const now = performance.now();
    if (sleepTicks(now) <= 0) {
      const direction = route.shift(), due = lastStepAt + stepDuration() + extra;
      // A slow test machine wakes this late. The next step still counts from when this one was due,
      // or a long route would fall further behind with each step.
      if (direction) move(direction, now - due < 250 ? due : now);
    }
    if (route.length > 0) scheduleRoute();
  }

  /** Game::playerAutoWalk: drops a queued manual move and walks the list. */
  function walkRoute(directions: MockDirection[]): void {
    clearTimeout(timer);
    timer = undefined;
    clearTimeout(routeTimer);
    route = [...directions];
    if (route.length > 0) scheduleRoute(0);
  }

  /** Creature::onCreatureMove with teleport: a step for timing, and the route ends. */
  function teleport(): void {
    lastStepAt = performance.now();
    lastCost = 1;
    extra = 0;
    abortRoute();
  }

  /** 0x69/0xBE (Game::playerStopAutoWalk → stopWalk). */
  function stop(): void {
    stopRoute();
    if (options.preciseDeadlines) clearTimeout(timer);
  }
  return {
    request, stop, walkRoute, teleport,
    destroy: () => { clearTimeout(timer); clearTimeout(routeTimer); },
  };
}
