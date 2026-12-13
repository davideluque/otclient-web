// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMinimap, minimapIndexToRgb } from '../lib/minimap';
import { bindMinimap } from '../lib/jamera/minimapBinding';
import { DatAttr, type ThingType } from '../lib/dat';
import type { GameWorld } from '../lib/GameWorld';

afterEach(() => document.body.replaceChildren());

describe('minimapIndexToRgb', () => {
  it('maps the 216-color cube corners and a known mid value', () => {
    expect(minimapIndexToRgb(0)).toBe(0x000000);
    expect(minimapIndexToRgb(215)).toBe(0xffffff);
    // 51 → r=1*51, g=2*51, b=3*51
    expect(minimapIndexToRgb(51)).toBe(0x336699);
  });
});

describe('createMinimap', () => {
  it('mounts, toggles visibility, destroys cleanly (no 2d ctx in happy-dom)', () => {
    const map = createMinimap({
      getCenter: () => ({ x: 0, y: 0, z: 7 }),
      tileColor: () => null,
    });
    const el = document.querySelector('.minimap') as HTMLElement;
    expect(el).toBeTruthy();
    expect(() => map.refresh()).not.toThrow();
    map.setVisible(false);
    expect(el.style.display).toBe('none');
    expect(document.body.style.getPropertyValue('--minimap-clearance')).toBe('');
    map.setVisible(true);
    expect(document.body.style.getPropertyValue('--minimap-clearance')).toBe('95.5px');
    map.destroy();
    expect(document.body.style.getPropertyValue('--minimap-clearance')).toBe('');
    expect(document.querySelector('.minimap')).toBeNull();
  });
});

describe('bindMinimap', () => {
  it('binds against a world + lazy datIndex and tears down its timer', () => {
    const world = { playerX: 10, playerY: 20, playerZ: 7, knownTiles: () => [], getTile: () => undefined } as unknown as GameWorld;
    const ground: ThingType = { id: 1, attrs: new Map([[DatAttr.MinimapColor, 24]]) } as unknown as ThingType;
    const datIndex = new Map([[1, ground]]);
    const binding = bindMinimap(world, () => datIndex);
    expect(binding.visible).toBe(true);
    binding.setVisible(false);
    expect(binding.visible).toBe(false);
    binding.destroy();
    expect(document.querySelector('.minimap')).toBeNull();
  });

  it('repaints once the .dat arrives and holds changes made while hidden', () => {
    vi.useFakeTimers();
    try {
      const world = { playerX: 10, playerY: 20, playerZ: 7, tileRevision: 0, getTile: () => undefined } as unknown as GameWorld;
      let dat: Map<number, ThingType> | null = null;
      const binding = bindMinimap(world, () => dat);
      const refresh = vi.spyOn(binding.minimap, 'refresh');
      vi.advanceTimersByTime(4000);
      expect(refresh).toHaveBeenCalledTimes(1);
      dat = new Map();
      vi.advanceTimersByTime(400);
      expect(refresh).toHaveBeenCalledTimes(2);
      binding.setVisible(false);
      world.playerY = 21;
      vi.advanceTimersByTime(800);
      expect(refresh).toHaveBeenCalledTimes(2);
      binding.setVisible(true);
      vi.advanceTimersByTime(400);
      expect(refresh).toHaveBeenCalledTimes(3);
      binding.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('bindMinimap refresh', () => {
  it('skips a timer repaint until the center, a tile or the .dat changes', () => {
    vi.useFakeTimers();
    try {
      const world = { playerX: 10, playerY: 20, playerZ: 7, tileRevision: 0, getTile: () => undefined };
      const binding = bindMinimap(world as unknown as GameWorld, () => new Map());
      const refresh = vi.spyOn(binding.minimap, 'refresh');
      const repaints = (): number => {
        refresh.mockClear();
        vi.advanceTimersByTime(400);
        return refresh.mock.calls.length;
      };
      expect(repaints()).toBe(1);
      expect(repaints()).toBe(0);
      world.playerX++;
      expect(repaints()).toBe(1);
      world.tileRevision++;
      expect(repaints()).toBe(1);
      expect(repaints()).toBe(0);
      binding.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('close button', () => {
  it('renders a ✕ that fires onClose', () => {
    let closed = 0;
    const map = createMinimap({
      getCenter: () => ({ x: 100, y: 100, z: 7 }),
      tileColor: () => null,
      onClose: () => { closed++; },
    }, document.body);
    const btn = document.querySelector('[aria-label="Close minimap"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    expect(closed).toBe(1);
    map.destroy();
  });
});
