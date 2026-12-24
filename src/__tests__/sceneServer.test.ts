import { describe, expect, it, vi } from 'vitest';
import { delayLine, random, type Link } from '../../proxy/sceneServer';
import { crowd, madeUpWorld } from '../../scripts/lib/sceneMap';

// The measuring scenes (#798) compare two builds, so both must get the same scene.
describe('the performance scenes', () => {
  it('make the same choices every time', () => {
    const [a, b] = [random(7), random(7)];
    expect(Array.from({ length: 5 }, a)).toEqual(Array.from({ length: 5 }, b));
    const world = madeUpWorld();
    const mobs = crowd(world, world.field, 50, 'monsters', { x: 8, y: 6 });
    expect(mobs).toHaveLength(50);
    expect(new Set(mobs.map(m => m.x + ',' + m.y)).size).toBe(50);
    expect(mobs.every(m => m.y !== world.field.y)).toBe(true); // The player's lane stays free.
    expect(crowd(world, world.field, 50, 'monsters', { x: 8, y: 6 })).toEqual(mobs);
  });

  it('delay packets without changing their order', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] });
    try {
      let link: Link = { rttMs: 130, jitterMs: 40, hiccupMs: 0, hiccupEveryMs: 0 };
      const seen: number[] = [], late = [1, 0, .5];
      const send = delayLine<number>(() => link, value => seen.push(value), () => late.shift() ?? 0);
      send(1); send(2); send(3);
      vi.advanceTimersByTime(64);
      expect(seen).toEqual([]);
      vi.advanceTimersByTime(42);
      expect(seen).toEqual([1, 2, 3]);
      link = { rttMs: 0, jitterMs: 0, hiccupMs: 0, hiccupEveryMs: 0 };
      send(4);
      expect(seen).toEqual([1, 2, 3, 4]);
    } finally { vi.useRealTimers(); }
  });
});
