import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameWorld } from '../lib/GameWorld';
import { createMapWalk } from '../lib/jamera/mapWalk';
import { Ground } from '../lib/mapRoute';
import type { WalkDirection } from '../lib/net/common/types';

const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** A server that walks routes over `rows`, 200 ms a step. Like the real ones it goes on with the route after a step it refused. */
function setup(rows: string[]) {
  const world = { playerX: 0, playerY: 0, playerZ: 7, playerCreatureId: 1,
    getTile: (x: number, y: number) => ({ creatures: creatures.has(x + ':' + y) ? [{ id: 9 }] : [] }) };
  const creatures = new Set<string>();
  const routes: WalkDirection[][] = [];
  let queue: WalkDirection[] = [];
  const stored = { loaded: true, loads: 0 }, held: boolean[] = [];
  const gaveUp = vi.fn(), halts = { n: 0 };
  const tile = (x: number, y: number) => rows[y]?.[x] ?? ' ';
  const walk = createMapWalk({
    world: world as unknown as GameWorld,
    ground: (x, y) => !stored.loaded || '# '.includes(tile(x, y)) ? Ground.Blocked : tile(x, y) === '>' ? Ground.ChangesFloor : Ground.Free,
    seen: (x, y) => stored.loaded && tile(x, y) !== ' ',
    send: route => { routes.push(route); queue = [...route]; },
    halt: () => { halts.n++; queue = []; },
    ready: () => stored.loaded,
    load: () => { stored.loads++; return new Promise(resolve => setTimeout(() => { stored.loaded = true; resolve(); }, 50)); },
    hold: on => { held.push(on); },
    gaveUp,
  });
  const server = setInterval(() => {
    const direction = queue.shift();
    if (direction === undefined) return;
    const [dx, dy] = STEP[direction];
    if (creatures.has((world.playerX + dx) + ':' + (world.playerY + dy))) { walk.refused(); return; }
    world.playerX += dx; world.playerY += dy;
  }, 200);
  return { halts, world, creatures, routes, walk, gaveUp, drop: () => { queue = []; }, stored, held, hand: () => { walk.stop(); queue = []; walk.refused(); }, end: () => clearInterval(server) };
}

describe('walking to a place on the map', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('sends one route and ends at the goal', async () => {
    const s = setup(['..#.', '..#.', '....']);
    expect(await s.walk.start({ x: 3, y: 0, z: 7 })).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.routes).toHaveLength(1);
    expect([s.world.playerX, s.world.playerY]).toEqual([3, 0]);
    expect(s.walk.active).toBe(false);
    expect(s.gaveUp).not.toHaveBeenCalled();
  });

  it('says why it does not start', async () => {
    const s = setup(['.#.... ', '.#.... ', '.#.... ']);
    expect(await s.walk.start({ x: 5, y: 1, z: 7 })).toBe('There is no way there.');
    expect(await s.walk.start({ x: 6, y: 1, z: 7 })).toBe('You have not been there yet.');
    expect(await s.walk.start({ x: 0, y: 1, z: 6 })).toBe('That is on another floor.');
    expect(await s.walk.start({ x: 0, y: 0, z: 7 })).toBe('You are already here.');
    expect(s.routes).toHaveLength(0);
  });

  it('goes to the free tile beside a wall that was picked', async () => {
    const s = setup(['....#', '....#']);
    expect(await s.walk.start({ x: 4, y: 0, z: 7 })).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.world.playerX, s.world.playerY]).toEqual([3, 0]);
  });

  it('walks farther than one packet holds', async () => {
    const s = setup(['.'.repeat(400)]);
    await s.walk.start({ x: 399, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(s.routes.map(route => route.length)).toEqual([255, 144]);
    expect(s.world.playerX).toBe(399);
  });

  it('goes around a creature that steps in the way', async () => {
    const s = setup(['......', '......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.creatures.add('3:0');
    await vi.advanceTimersByTimeAsync(4000);
    expect([s.world.playerX, s.world.playerY]).toEqual([5, 0]);
    expect(s.routes).toHaveLength(2);
  });

  it('gives up when the way stays closed', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.creatures.add('3:0');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.gaveUp).toHaveBeenCalledExactlyOnceWith('Something is in the way.');
    expect(s.walk.active).toBe(false);
  });

  it('starts again when the server forgot the route', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.drop();
    await vi.advanceTimersByTimeAsync(4000);
    expect(s.world.playerX).toBe(5);
  });

  it('any movement by hand ends it, without a word', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.hand();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.routes).toHaveLength(1);
    expect(s.walk.active).toBe(false);
    expect(s.gaveUp).not.toHaveBeenCalled();
  });

  it('ends when the floor changes', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.world.playerZ = 8;
    s.drop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.routes).toHaveLength(1);
  });

  it('leaves the old route at once when a step is refused', async () => {
    const s = setup(['.#....', '......', '.#....']); // The old route goes on east from the wrong row.
    await s.walk.start({ x: 5, y: 1, z: 7 });
    s.creatures.add('0:1');
    await vi.advanceTimersByTimeAsync(900);
    s.creatures.clear();
    await vi.advanceTimersByTimeAsync(4000);
    expect([s.world.playerX, s.world.playerY]).toEqual([5, 1]);
  });

  it('plans anew when a step takes the player off the way', async () => {
    const s = setup(['......', '......', '......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.world.playerY = 2;
    await vi.advanceTimersByTimeAsync(4000);
    expect([s.world.playerX, s.world.playerY]).toEqual([5, 0]);
    expect(s.routes).toHaveLength(2);
  });

  it('goes around a wall the map does not know after two refusals', async () => {
    const s = setup(['....', '....']);
    s.world.getTile = () => ({ creatures: [] }); // Nothing to see there.
    s.creatures.add('2:0');
    await s.walk.start({ x: 3, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(5000);
    expect([s.world.playerX, s.world.playerY]).toEqual([3, 0]);
  });

  it('reads the rest of the map from storage before it says there is no way', async () => {
    const s = setup(['....']);
    s.stored.loaded = false;
    const answer = s.walk.start({ x: 3, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(100);
    expect(await answer).toBeNull();
    expect(s.stored.loads).toBe(1);
    expect(s.held).toEqual([true]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.held).toEqual([true, false]);
  });

  it('drops a search nobody waits for any more', async () => {
    const s = setup(['....']);
    s.stored.loaded = false;
    const answer = s.walk.start({ x: 3, y: 0, z: 7 });
    s.walk.forgetSearch();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await answer).toBeNull();
    expect(s.routes).toHaveLength(0);
  });

  it('keeps walking when the next place picked cannot be reached', async () => {
    const s = setup(['.....#. ']);
    await s.walk.start({ x: 4, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(250);
    expect(await s.walk.start({ x: 6, y: 0, z: 7 })).toBe('There is no way there.');
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.world.playerX).toBe(4);
    expect(s.walk.active).toBe(false);
  });

  it('walks up to a wall on the side the player can reach', async () => {
    const s = setup(['...#..']);
    s.world.playerX = 5;
    await s.walk.start({ x: 3, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.world.playerX).toBe(4);
  });

  it('halts the server where the walk ends on another floor', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    s.world.playerZ = 8;
    const x = s.world.playerX;
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.world.playerX, s.halts.n, s.walk.active]).toEqual([x, 1, false]);
  });

  it('does not walk a floor the player left during the search', async () => {
    const s = setup(['......']);
    s.stored.loaded = false;
    const answer = s.walk.start({ x: 5, y: 0, z: 7 });
    s.world.playerZ = 8;
    await vi.advanceTimersByTimeAsync(100);
    expect(await answer).toBe('That is on another floor.');
    expect(s.routes).toHaveLength(0);
  });

  it('still starts the next walk when the last one ends during its search', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 1, y: 0, z: 7 });
    s.stored.loaded = false;
    await vi.advanceTimersByTimeAsync(180);
    const answer = s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await answer).toBeNull();
    expect(s.world.playerX).toBe(5);
  });

  it('knows a player who went far while the page slept', async () => {
    const s = setup(['.'.repeat(80)]);
    await s.walk.start({ x: 79, y: 0, z: 7 });
    s.world.playerX = 60; s.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(s.routes).toHaveLength(1);
    s.world.playerX = 79;
    await vi.advanceTimersByTimeAsync(100);
    expect([s.routes.length, s.walk.active]).toEqual([1, false]);
  });

  it('sends nothing for a refusal on another floor', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    s.world.playerZ = 8;
    s.walk.refused();
    expect([s.routes.length, s.halts.n, s.walk.active]).toEqual([1, 1, false]);
  });

  it('never takes stairs beside a wall that was picked', async () => {
    const s = setup(['...>#', '.....']);
    await s.walk.start({ x: 4, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.world.playerX, s.world.playerY]).toEqual([4, 1]);
  });

  it('comes back when a late step of the last route took it one too far', async () => {
    const s = setup(['......']);
    await s.walk.start({ x: 5, y: 0, z: 7 });
    await vi.advanceTimersByTimeAsync(450);
    expect(s.world.playerX).toBe(2);
    await s.walk.start({ x: 3, y: 0, z: 7 });
    // The server took one more step of the old route before it got the new one.
    s.world.playerX = 3;
    await vi.advanceTimersByTimeAsync(210);
    expect(s.world.playerX).toBe(4);
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.world.playerX, s.walk.active]).toEqual([3, false]);
  });

  it('walks to the near side of a wall', async () => {
    const s = setup(['...#.', ...Array.from({ length: 6 }, () => '...#.'), '.....']);
    s.world.playerX = 4; s.world.playerY = 2;
    expect(await s.walk.start({ x: 3, y: 2, z: 7 })).toBe('You are already here.');
    s.world.playerY = 0;
    expect(await s.walk.start({ x: 3, y: 2, z: 7 })).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.world.playerX, s.world.playerY]).toEqual([4, 2]);
  });
});
