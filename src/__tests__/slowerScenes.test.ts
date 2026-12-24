import { expect, it } from 'vitest';
import { slowerScenes } from '../../scripts/lib/slower';

const rounds = (...ms: number[]) => ms.map(busyMs => ({ fight: { busyMs } }));

it('warns only when every round is clearly slower', () => {
  expect(slowerScenes(rounds(400, 420, 410), rounds(520, 560, 540), 20)).toEqual([
    '"fight" takes at least 30% more work per second of play: 400, 420, 410 ms before, 520, 560, 540 ms now.',
  ]);
  expect(slowerScenes(rounds(400, 420, 410), rounds(520, 430, 540), 20)).toEqual([]); // One busy moment.
  expect(slowerScenes(rounds(400, 800, 410), rounds(410, 820, 400), 20)).toEqual([]); // The machine was slow for both.
  expect(slowerScenes(rounds(400), rounds(300), 20)).toEqual([]);
});
