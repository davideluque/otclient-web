import { expect, it } from 'vitest';
import { writeDat } from '../../scripts/lib/assetWriter';
import { DatAttr, parseThings } from '../lib/dat';
import { planPose } from '../lib/webAssets/creaturePoses';

it('draws the rider on the mount, both at the displacement of the mount', () => {
  const dat = parseThings(writeDat({
    web: true, items: [{ groups: [{ spriteIds: [1] }] }],
    creatures: [
      { groups: [{ width: 2, height: 2, patternZ: 2, spriteIds: [1, 2, 3, 4, 5, 6, 7, 8] }] },
      { groups: [{ width: 2, height: 2, spriteIds: [9, 10, 11, 12] }] },
    ],
  }).buffer);
  dat.creatures[0].attrs.set(DatAttr.Displacement, { x: 8, y: 8 });
  const things = new Map(dat.creatures.map((thing) => [thing.id, thing]));
  const look = { lookType: 1, head: 0, body: 0, legs: 0, feet: 0 };

  expect(planPose(look, 2, 0, things)!.displacement).toEqual({ x: 40, y: 40 });

  const mounted = planPose({ ...look, mount: 2 }, 2, 0, things)!;
  expect(mounted).toMatchObject({ width: 64, height: 64, displacement: { x: 32, y: 32 } });
  const [mount, rider] = mounted.passes.map((pass) => pass.base);
  expect(mount.map((cell) => cell.sprite)).toEqual([9, 10, 11, 12]);
  expect(rider.map((cell) => cell.sprite)).toEqual([5, 6, 7, 8]);
  expect(rider.map(({ x, y }) => [x, y])).toEqual(mount.map(({ x, y }) => [x, y]));
});
