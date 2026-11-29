import { expect, it } from 'vitest';
import { TileIndex } from '../lib/tileIndex';

it('round-trips boundary tiles and keeps neighbouring rows and floors separate', () => {
  const index = new TileIndex<{x: number; y: number; z: number}>();
  const points = [
    {x: 0, y: 65535, z: 0}, {x: 65535, y: 65535, z: 15},
    {x: 65535, y: 0, z: 0}, {x: 65535, y: 65535, z: 0},
  ];
  for (const tile of points) index.set(tile);
  for (const tile of points) expect(index.get(tile.x, tile.y, tile.z)).toBe(tile);
  expect(index.get(-1, 1, 0)).toBeUndefined();
  expect(index.get(65536, 65534, 0)).toBeUndefined();
  expect(index.get(0, -1, 1)).toBeUndefined();
  index.set({ ...points[1] });
  expect(index.size).toBe(4);
  index.delete(65535, 65535, 15);
  index.delete(65535, 65535, 15);
  expect(index.size).toBe(3);
  expect(index.get(65535, 65535, 0)).toBe(points[3]);
});

it('scans inclusive bounds in painter order, including sparse and partially off-map regions', () => {
  const index = new TileIndex<{x: number; y: number; z: number}>();
  for (const [x,y,z] of [[3,2,7],[0,2,7],[0,0,7],[3,1,6],[4,2,7]]) index.set({x,y,z});
  expect([...index.region(-1,-1,3,2,7)].map(t => [t.x,t.y])).toEqual([[0,0],[0,2],[3,2]]);
  expect([...index.region(3,3,0,0,7)]).toEqual([]);
});
