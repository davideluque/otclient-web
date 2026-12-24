type Runs = Record<string, { busyMs: number }>[];

/**
 * The scenes that clearly need more main thread work than before. Rounds are
 * compared one with one, since the two sites of a round ran right after each
 * other: a machine that was busy for a while does not count against either.
 */
export function slowerScenes(before: Runs, after: Runs, percent: number): string[] {
  return Object.keys(before[0]).flatMap(scene => {
    const more = after.map((round, i) => round[scene].busyMs / before[i][scene].busyMs * 100 - 100);
    if (!more.every(m => m >= percent)) return [];
    const ms = (runs: Runs) => runs.map(r => r[scene].busyMs).join(', ');
    return [`"${scene}" takes at least ${Math.round(Math.min(...more))}% more work per second of play: ${ms(before)} ms before, ${ms(after)} ms now.`];
  });
}
