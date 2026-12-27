import { expect, it } from 'vitest';
import { DatAttr, type ThingType } from '../lib/dat';
import { standingAt } from '../lib/render/standing';

const [GRASS, BOX, ARCH] = [1, 2, 3];
const thing = (...attrs: [number, unknown][]) => ({ attrs: new Map(attrs) }) as ThingType;
const types = new Map([[GRASS, thing()], [BOX, thing([DatAttr.Elevation, 8])], [ARCH, thing([DatAttr.Elevation, 8], [DatAttr.OnTop, true])]]);
/** Two boxes on 5,5; five on 7,5; an arch over 9,5; grass everywhere. */
const piles: Record<string, number[]> = { '5,5': [BOX, BOX], '7,5': [BOX, BOX, BOX, BOX, BOX], '9,5': [ARCH] };
const world = { getTile: (x: number, y: number) => ({ items: [GRASS, ...piles[`${x},${y}`] ?? []].map(id => ({ id })) }) };
/** How far up and to the left of its tiles someone at this place is drawn, in pixels. */
function lift(x: number, y: number) {
  const at = standingAt(world, types, { x, y }, 7), left = (x - at.x) * 32, up = (y - at.y) * 32;
  expect(left).toBeCloseTo(up);
  return Math.round(up * 100) / 100;
}

it('stands on the ground, on two boxes, on a high pile and under an arch', () => {
  expect([lift(3, 5), lift(5, 5), lift(7, 5), lift(9, 5)]).toEqual([0, 16, 24, 0]);
});
it('goes up and down evenly on the way, straight and diagonally', () => {
  expect([lift(4.25, 5), lift(4.75, 5), lift(5.5, 5), lift(5, 4.5)]).toEqual([4, 12, 8, 8]);
  expect([lift(4.25, 4.25), lift(5.25, 4.75), lift(4.5, 4.5)]).toEqual([4, 12, 8]);
});
it('is not lifted by a box it only passes diagonally', () => {
  expect([lift(4.25, 5.75), lift(4.75, 5.25)]).toEqual([4, 12]); // Onto the box, from the south-west.
  expect([lift(5.25, 4.25), lift(5.5, 4.5), lift(5.75, 4.75)]).toEqual([0, 0, 0]); // Past it, from 5,4 to 6,5.
});
