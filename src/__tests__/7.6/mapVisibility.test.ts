import { describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';

describe('the server map window', () => {
  const map = new GameProtocol().map;
  const viewer = { x: 100, y: 100, z: 7 };

  it('includes all four asymmetric edges and excludes the first tile beyond each', () => {
    for (const [x, y] of [[92, 94], [109, 107]]) {
      expect(map.isPositionVisible(viewer, { x, y, z: 7 })).toBe(true);
    }
    for (const [x, y] of [[91, 100], [110, 100], [100, 93], [100, 108]]) {
      expect(map.isPositionVisible(viewer, { x, y, z: 7 })).toBe(false);
    }
  });

  it('projects the window onto each floor and respects the surface and underground ranges', () => {
    expect(map.isPositionVisible(viewer, { x: 110, y: 108, z: 6 })).toBe(true);
    expect(map.isPositionVisible(viewer, { x: 92, y: 100, z: 6 })).toBe(false);
    expect(map.isPositionVisible(viewer, { ...viewer, z: 8 })).toBe(false);
    const below = { ...viewer, z: 11 };
    expect(map.isPositionVisible(below, { x: 90, y: 92, z: 13 })).toBe(true);
    expect(map.isPositionVisible(below, { ...viewer, z: 8 })).toBe(false);
  });
});
