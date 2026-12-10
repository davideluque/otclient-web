export type MockDirection = 'north' | 'east' | 'south' | 'west'
  | 'northeast' | 'southeast' | 'southwest' | 'northwest';

const isDiagonal = (direction: MockDirection): boolean => direction.length > 5;

// Jamera keeps one replaceable premature movement task per player. The task
// rechecks the delay when it runs. Scheduler tasks wait at least 50 ms.
// Diagonals follow creature.cpp: a request waits 1.5× the remaining step
// (getWalkDelay) and the step itself costs twice the tile (lastStepCost = 2).
export function createMockWalker(execute: (direction: MockDirection, at: number) => void, occupiedTileDuration: () => number,
  options: { preciseDeadlines?: boolean } = {},
) {
  let nextStepAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function request(direction: MockDirection): void {
    const now = performance.now();
    const remaining = nextStepAt - now;
    if (remaining > 0) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        request(direction);
      }, Math.max(options.preciseDeadlines ? 0 : 50, Math.ceil(remaining * (isDiagonal(direction) ? 1.5 : 1))));
      return;
    }
    execute(direction, now);
    nextStepAt = now + occupiedTileDuration() * (isDiagonal(direction) ? 2 : 1);
  }

  function stop(): void {
    if (options.preciseDeadlines) clearTimeout(timer);
  }
  return { request, stop, destroy: () => clearTimeout(timer) };
}
