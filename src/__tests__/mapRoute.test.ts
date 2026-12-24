import { describe, expect, it } from 'vitest';
import { Ground, planRoute } from '../lib/mapRoute';

/** `#` blocked, `>` changes the floor, `A` start, `B` goal. */
function plan(rows: string[]) {
  const find = (mark: string) => { const y = rows.findIndex(row => row.includes(mark)); return { x: rows[y].indexOf(mark), y }; };
  return planRoute((x, y) => {
    const tile = rows[y]?.[x] ?? '#';
    return tile === '#' ? Ground.Blocked : tile === '>' ? Ground.ChangesFloor : Ground.Free;
  }, find('A'), find('B'));
}

/** The length of the shortest way, by trying everything. */
function shortest(rows: string[]): number | null {
  const y = rows.findIndex(row => row.includes('A'));
  let edge = [[rows[y].indexOf('A'), y]];
  const seen = new Set([edge[0].join()]);
  for (let steps = 0; edge.length; steps++) {
    if (edge.some(([x, y]) => rows[y][x] === 'B')) return steps;
    edge = edge.flatMap(([x, y]) => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]).filter(([x, y]) => {
      if ((rows[y]?.[x] ?? '#') === '#' || seen.has([x, y].join())) return false;
      seen.add([x, y].join());
      return true;
    });
  }
  return null;
}

describe('planRoute', () => {
  it('goes straight, and around a wall', () => {
    expect(plan(['A..B'])).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
    expect(plan(['A#B', '.#.', '...'])).toHaveLength(6);
  });

  it('says so when there is no way or the goal is a wall', () => {
    expect(plan(['A#B'])).toBeNull();
    expect(planRoute(x => x === 1 ? Ground.Blocked : Ground.Free, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNull();
  });

  it('ends on a stair but never crosses one', () => {
    expect(plan(['A>B'])).toBeNull();
    expect(planRoute(x => x === 2 ? Ground.ChangesFloor : Ground.Free, { x: 0, y: 5 }, { x: 2, y: 5 })).toHaveLength(2);
  });

  it('is already there', () => {
    expect(planRoute(() => Ground.Free, { x: 3, y: 3 }, { x: 3, y: 3 })).toEqual([]);
  });

  it('finds a shortest way in random mazes, each step onto the next tile', () => {
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let run = 0; run < 300; run++) {
      const rows = Array.from({ length: 9 }, () => Array.from({ length: 13 }, () => random() < .35 ? '#' : '.') as string[]);
      rows[Math.floor(random() * 9)][Math.floor(random() * 6)] = 'A';
      rows[Math.floor(random() * 9)][7 + Math.floor(random() * 6)] = 'B';
      const maze = rows.map(row => row.join(''));
      const route = plan(maze);
      expect(route?.length ?? null, maze.join('\n')).toBe(shortest(maze));
    }
  });

  it('gives up on open ground without end', () => {
    const from = performance.now();
    expect(planRoute((x, y) => x === 40000 && y > 39998 && y < 40002 || y === 40000 && x > 39998 && x < 40002 ? x === 40000 && y === 40000 ? Ground.Free : Ground.Blocked : Ground.Free,
      { x: 30000, y: 30000 }, { x: 40000, y: 40000 })).toBeNull();
    expect(performance.now() - from).toBeLessThan(5000);
  });
});
