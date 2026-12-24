import { expect, it } from 'vitest';
import { moveColour, randomOutfit, stepIn } from '../lib/outfitChoice';

it('moves through the grid of 19 by 7 colours', () => {
  expect(moveColour(20, 'up', false)).toBe(1);
  expect(moveColour(20, 'down', false)).toBe(39);
  expect(moveColour(20, 'left', false)).toBe(19);
  expect(moveColour(20, 'right', false)).toBe(21);
});
it('wraps within the row or column on a new press and stops there while held', () => {
  expect(moveColour(18, 'right', false)).toBe(0);
  expect(moveColour(18, 'right', true)).toBe(18);
  expect(moveColour(19, 'left', false)).toBe(37);
  expect(moveColour(3, 'up', false)).toBe(117);
  expect(moveColour(3, 'up', true)).toBe(3);
  expect(moveColour(132, 'down', false)).toBe(18);
});
it('steps through names the same way', () => {
  expect([stepIn(3, 0, 1, false), stepIn(3, 2, 1, false), stepIn(3, 2, 1, true), stepIn(3, 0, -1, false)]).toEqual([1, 0, 2, 2]);
});
it('picks only offered outfits, with the addons of that outfit and colours of the grid', () => {
  const current = { lookType: 128, head: 1, body: 2, legs: 3, feet: 4, addons: 0, mount: 7 };
  const choices = [{ lookType: 128, name: 'Citizen', addons: 3 }, { lookType: 150, name: 'Wizard', addons: 1 }];
  expect(randomOutfit(current, choices, () => 0)).toEqual({ lookType: 128, addons: 3, head: 0, body: 0, legs: 0, feet: 0, mount: 7 });
  expect(randomOutfit(current, choices, () => .999)).toEqual({ lookType: 150, addons: 1, head: 132, body: 132, legs: 132, feet: 132, mount: 7 });
});
