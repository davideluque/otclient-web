// @vitest-environment happy-dom
import { Container, Texture } from 'pixi.js';
import { expect, it } from 'vitest';
import { DatAttr, ThingCategory, type ThingType } from '../lib/dat';
import { renderTile } from '../lib/tileRenderer';

const [COUNTER, DEPOT, TABLE, VASE, BOX, ARCH] = [1, 2, 3, 4, 5, 6];
function thing(id: number, elevation = 0, more: [number, true | { x: number; y: number }][] = []): [number, ThingType] {
  return [id, {
    id, category: ThingCategory.Item, attrs: new Map<number, unknown>([...elevation ? [[DatAttr.Elevation, elevation] as const] : [], ...more]),
    frameGroup: { width: 1, height: 1, exactSize: 32, layers: 1, numPatternX: 1, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [id] },
  } as ThingType];
}
const types = new Map([
  thing(COUNTER, 16), thing(DEPOT, 8, [[DatAttr.Displacement, { x: 8, y: 8 }]]), thing(TABLE, 12), thing(VASE), thing(BOX, 10),
  thing(ARCH, 8, [[DatAttr.OnTop, true]]),
]);
/** How far left and up of its tile each thing of the pile is drawn, from the bottom up. */
function shifts(...ids: number[]) {
  const container = new Container(), x = 10, y = 20;
  renderTile({ x, y, z: 7, flags: 0, items: ids.map(clientId => ({ clientId })) }, container, [], types, () => Texture.WHITE);
  return container.children.map(sprite => [x * 32 - sprite.x, y * 32 - sprite.y]);
}

// The rule of OTClient's Tile::draw: dest - drawElevation, the same number from x and from y, 24 at most.
it('sets a depot box on its counter, up and to the left', () => {
  expect(shifts(COUNTER, DEPOT)).toEqual([[0, 0], [24, 24]]); // 16 for the counter, 8 of its own.
});
it('sets a thing on a table', () => {
  expect(shifts(TABLE, VASE)).toEqual([[0, 0], [12, 12]]);
});
it('stacks boxes, never higher than 24 pixels', () => {
  expect(shifts(BOX, BOX, BOX, BOX, VASE)).toEqual([[0, 0], [10, 10], [20, 20], [24, 24], [24, 24]]);
});
it('leaves what is always on top in its place, and it raises nothing', () => {
  expect(shifts(BOX, ARCH, VASE)).toEqual([[0, 0], [0, 0], [10, 10]]);
});
