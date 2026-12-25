import { afterEach, expect, it, vi } from 'vitest';
import { RecentValues } from '../lib/jamera/recentValues';

afterEach(() => { vi.useRealTimers(); });

it('keeps only the last seconds, also when nobody reads them', () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const values = new RecentValues();
  for (let i = 0; i < 100; i++) {
    values.push(i);
    vi.advanceTimersByTime(1000);
  }
  expect(values.size).toBeLessThan(20);
});
