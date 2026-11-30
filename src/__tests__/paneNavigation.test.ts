import { expect, it } from 'vitest';
import { Direction } from '../lib/player';
import { movePaneSlot } from '../lib/gamepad/paneNavigation';

it('moves between occupied container slots in four columns without wrapping to another row', () => {
  expect(movePaneSlot(3,Direction.East,7,4)).toBe(3);
  expect(movePaneSlot(4,Direction.West,7,4)).toBe(4);
  expect(movePaneSlot(3,Direction.South,7,4)).toBe(6);
  expect(movePaneSlot(6,Direction.North,7,4)).toBe(2);
  expect(movePaneSlot(6,Direction.South,7,4)).toBe(6);
  expect(movePaneSlot(3,Direction.West,0,4)).toBe(0);
});
