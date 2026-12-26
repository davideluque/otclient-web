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
// - A route steps on its own event: the first after a full step from rest
//   (getEventStepTicks), each failure sends 0xB5 and the route goes on.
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

  function scheduleRoute(): void {
    const sleep = sleepTicks(performance.now());
    routeTimer = setTimeout(routeStep, Math.max(50, sleep > 0 ? sleep : stepDuration()));
  }

  function routeStep(): void {
    routeTimer = undefined;
    const now = performance.now();
    if (sleepTicks(now) <= 0) {
      const direction = route.shift();
      if (direction) move(direction, now);
    }
    if (route.length > 0) scheduleRoute();
  }

  /** Game::playerAutoWalk: drops a queued manual move and walks the list. */
  function walkRoute(directions: MockDirection[]): void {
    clearTimeout(timer);
    timer = undefined;
    clearTimeout(routeTimer);
    route = [...directions];
    if (route.length > 0) scheduleRoute();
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

export interface CanaryWalkerOptions extends Pick<MockWalkerOptions, 'blocked' | 'onCancel' | 'onCharged'> {
  /** A refused step makes the next one wait a whole step, as the server did in December 2026. */
  waitAfterRefusal?: boolean;
}

// Canary's walk pacing for one player, from creature.cpp and Game::playerMove:
// - There is one walk event and one list of directions. A manual move replaces
//   the list. While an event waits, the move waits for it; else it runs at once.
// - A step's end is lastStep + duration × lastStepCost: 3 after a diagonal,
//   2 after a floor change. Nothing else makes a diagonal wait longer.
// - A refused step sends 0xB5 and plans the next event (addEventWalk with
//   RespectDelay): a whole step × lastStepCost, although the player stands.
export function createCanaryWalker(execute: (direction: MockDirection, at: number) => void, occupiedTileDuration: () => number,
  { waitAfterRefusal = true, ...options }: CanaryWalkerOptions = {},
) {
  let lastStepAt = -Infinity, lastCost = 1;
  let list: MockDirection[] = [];
  let event: ReturnType<typeof setTimeout> | undefined;

  const duration = (): number => occupiedTileDuration() * lastCost;
  const delay = (): number => lastStepAt + duration() - performance.now();

  function plan(immediate: boolean): void {
    if (event !== undefined) return;
    const wait = delay();
    if (wait <= 0 && immediate) {
      event = setTimeout(onWalk, 1);
      onWalk();
      return;
    }
    event = setTimeout(onWalk, Math.ceil(wait > 0 ? wait : duration()));
  }

  function onWalk(): void {
    let refused = false;
    if (delay() <= 0) {
      const direction = list.shift();
      if (direction === undefined) {
        clearTimeout(event);
        event = undefined;
      } else if (options.blocked?.(direction)) {
        refused = true;
        options.onCancel?.();
      } else {
        lastStepAt = performance.now();
        lastCost = isDiagonal(direction) ? 3 : 1;
        execute(direction, lastStepAt);
        options.onCharged?.(duration());
      }
    }
    if (event === undefined) return;
    clearTimeout(event);
    event = undefined;
    if (!refused || waitAfterRefusal) plan(false);
  }

  return {
    request(direction: MockDirection): void {
      list = [direction];
      plan(true);
    },
    destroy: () => clearTimeout(event),
  };
}
