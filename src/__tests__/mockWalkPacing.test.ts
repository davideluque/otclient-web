import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMockWalker } from '../../proxy/mockWalkPacing';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('executes the first move immediately and replaces an early move with the newest one', () => {
  const execute = vi.fn();
  const walker = createMockWalker(execute, () => 680);
  walker.request('east');
  walker.request('east');
  vi.advanceTimersByTime(200);
  walker.request('north');
  vi.advanceTimersByTime(479);
  expect(execute.mock.calls.map(([direction]) => direction)).toEqual(['east']);
  vi.advanceTimersByTime(1);
  expect(execute.mock.calls.map(([direction]) => direction)).toEqual(['east', 'north']);
});

it('waits at least 50ms to run a queued move and cancels pending work on disconnect', () => {
  const execute = vi.fn();
  const walker = createMockWalker(execute, () => 455);
  walker.request('east');
  vi.advanceTimersByTime(450);
  walker.request('north');
  vi.advanceTimersByTime(49);
  expect(execute).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(execute).toHaveBeenCalledTimes(2);
  walker.request('west');
  walker.destroy();
  vi.runAllTimers();
  expect(execute).toHaveBeenCalledTimes(2);
});

it('rechecks a queued move when another direction executes during the scheduler minimum', () => {
  const execute = vi.fn();
  const walker = createMockWalker(execute, () => 455);
  walker.request('east');
  vi.advanceTimersByTime(450);
  walker.request('north');
  vi.advanceTimersByTime(10);
  walker.request('west');
  vi.advanceTimersByTime(454);
  expect(execute.mock.calls.map(([direction]) => direction)).toEqual(['east', 'west']);
  vi.advanceTimersByTime(1);
  expect(execute.mock.calls.map(([direction]) => direction)).toEqual(['east', 'west', 'north']);
});

it('can model a precise movement scheduler without changing the default server floor', () => {
  const execute = vi.fn();
  const walker = createMockWalker(execute, () => 455, { preciseDeadlines: true });
  walker.request('east');
  vi.advanceTimersByTime(450);
  walker.request('north');
  vi.advanceTimersByTime(4);
  expect(execute).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(execute.mock.calls[1]).toEqual(['north', 455]);
  walker.destroy();
});

it.each([false,true])('stop-walk cancels only on a server with precise deadlines (%s)', preciseDeadlines => {
  const execute = vi.fn();
  const walker = createMockWalker(execute, () => 455, {preciseDeadlines});
  walker.request('east');
  walker.request('north');
  walker.stop();
  vi.advanceTimersByTime(455);
  expect(execute.mock.calls.map(([direction]) => direction)).toEqual(preciseDeadlines ? ['east'] : ['east','north']);
  walker.destroy();
});

it('charges a diagonal twice the tile and delays one requested mid-step by 1.5x the remainder', () => {
  {
    const steps: Array<[string, number]> = [];
    const walker = createMockWalker((dir, at) => steps.push([dir, at]), () => 400, { preciseDeadlines: true });
    walker.request('northeast');
    vi.advanceTimersByTime(600); // 200 ms of the 800 ms diagonal remain
    walker.request('east');
    vi.advanceTimersByTime(200);
    walker.request('southeast'); // a straight 400 ms step just started
    vi.advanceTimersByTime(1000);
    const t0 = steps[0][1];
    expect(steps.map(([dir, at]) => [dir, Math.round(at - t0)])).toEqual([
      ['northeast', 0], ['east', 800], ['southeast', 1400],
    ]);
    walker.destroy();
  }
});

it('charges each step the duration of the tile it entered, doubled for a diagonal', () => {
  const charged: number[] = [];
  let x = 0;
  const walker = createMockWalker(() => { x++; }, () => (x % 2 ? 681 : 454), { onCharged: (ms) => charged.push(ms) });
  walker.request('east');
  vi.advanceTimersByTime(681);
  walker.request('east');
  vi.advanceTimersByTime(454);
  walker.request('northeast');
  expect(charged).toEqual([681, 454, 1362]);
  walker.destroy();
});

it('walks a route like the server: at once from rest, a 0xB5 per failed step, and a manual move aborts it', () => {
  const steps: Array<[string, number]> = [];
  let cancels = 0;
  const t0 = performance.now();
  const walker = createMockWalker((dir) => steps.push([dir, performance.now() - t0]), () => 454, {
    blocked: (dir) => dir === 'west',
    onCancel: () => cancels++,
  });
  walker.walkRoute(['north', 'west', 'north', 'north', 'north']);
  vi.advanceTimersByTime(1400);
  expect(steps).toEqual([['north', 0], ['north', 908], ['north', 1362]]);
  expect(cancels).toBe(1); // the blocked west step
  walker.request('east'); // stopWalk: one more step charged, the route aborted
  expect(cancels).toBe(2);
  vi.advanceTimersByTime(2000);
  expect(steps.map(([dir]) => dir)).toEqual(['north', 'north', 'north', 'east']);
  expect(Math.round(steps[3][1])).toBe(1362 + 908);
  walker.destroy();
});

it.each(['stop', 'teleport'] as const)('%s ends an active route with a 0xB5', (how) => {
  const execute = vi.fn();
  let cancels = 0;
  const walker = createMockWalker(execute, () => 454, { onCancel: () => cancels++ });
  walker.walkRoute(['north', 'north']);
  vi.advanceTimersByTime(100);
  expect(execute).toHaveBeenCalledTimes(1);
  walker[how]();
  expect(cancels).toBe(1);
  vi.advanceTimersByTime(2000);
  expect(execute).toHaveBeenCalledTimes(1);
  walker.destroy();
});
