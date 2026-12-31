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
    map.setVisible(true);
    map.destroy();
    expect(document.querySelector('.minimap')).toBeNull();
  });
});

describe('the zoom of the minimap', () => {
  afterEach(() => localStorage.clear());
  const make = () => createMinimap({ getCenter: () => ({ x: 0, y: 0, z: 7 }), tileColor: () => null });
  const turn = (el: HTMLElement, deltaY: number) => {
    const event = new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true });
    el.dispatchEvent(event);
    return event;
  };

  it('goes nearer and further with the wheel, stops at both ends, and is remembered', () => {
    const map = make(), first = map.radius;
    expect(turn(map.el, -100).defaultPrevented).toBe(true);
    expect(map.radius).toBeLessThan(first);
    for (let i = 0; i < 20; i++) turn(map.el, -100);
    const nearest = map.radius;
    expect(nearest).toBe(10);
    for (let i = 0; i < 20; i++) map.zoom(-1);
    expect(map.radius).toBe(63);
    expect(map.el.querySelector('canvas')!.width ** 2).toBeLessThan(128 * 129); // See RADII.
    map.destroy();
    expect(make().radius).toBe(63);
  });

  it('adds up the small turns of a trackpad', () => {
    const map = make(), first = map.radius;
    for (let i = 0; i < 9; i++) turn(map.el, 10);
    expect(map.radius).toBe(first);
    turn(map.el, 15);
    expect(map.radius).toBeGreaterThan(first);
  });

  it('counts Ctrl and Cmd turns separately from zoom and prevents page zoom', () => {
    const map = make(), first = map.radius;
    const change = (deltaY: number, key = 'ctrlKey') => {
      const event = new WheelEvent('wheel', { deltaY, cancelable: true });
      Object.defineProperty(event, key, { value: true }); // happy-dom drops it.
      map.el.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      return map.center.z;
    };
    turn(map.el, -50);
    for (let i = 0; i < 9; i++) expect(change(-10)).toBe(7);
    expect(change(-10)).toBe(6);
    expect(change(200, 'metaKey')).toBe(8);
    expect(change(1000)).toBe(15);
    expect(change(-2000)).toBe(0);
    expect(map.radius).toBe(first);
    turn(map.el, -50);
    expect(map.radius).toBeLessThan(first);
    expect(turn(map.el, 0).defaultPrevented).toBe(false);
  });

  it('starts as usual when what was saved is no zoom it has', () => {
    localStorage.setItem('otclient.minimap.radius', '9999');
    expect(make().radius).toBe(28);
  });
});

describe('pointing at the small map', () => {
  const elementFromPoint = document.elementFromPoint;
  afterEach(() => { localStorage.clear(); document.elementFromPoint = elementFromPoint; });
  function make() {
    const me = { x: 100, y: 200, z: 7 }, walkTo = vi.fn(), openMap = vi.fn();
    const map = createMinimap({ getCenter: () => me, tileColor: () => null, walkTo, openMap });
    const canvas = map.el.querySelector('canvas')!;
    canvas.setPointerCapture = () => {};
    document.elementFromPoint = () => canvas;
    canvas.getBoundingClientRect = () => new DOMRect(30, 40, 164, 164);
    const point = (type: string, dx = 0, dy = 0, pointerType = 'mouse', button = 0) => {
      canvas.dispatchEvent(new PointerEvent(type, { pointerType, pointerId: 1, clientX: 112 + dx, clientY: 122 + dy, button }));
    };
    const tool = (label: string) => map.el.querySelector<HTMLButtonElement>('[title="' + label + '"]')!.click();
    return { map, canvas, me, point, tool, walkTo, openMap };
  }

  it('clicks the zoomed and dragged picture on its own floor, even before a step is painted', () => {
    const { map, me, point, tool, walkTo } = make();
    tool('Zoom in'); // 41 tiles, four pixels each.
    point('pointerdown');
    point('pointermove', 12, -8);
    point('pointerup', 12, -8);
    expect(walkTo).not.toHaveBeenCalled();
    tool('Floor up');
    expect(map.center).toEqual({ x: 97, y: 202, z: 6 });
    me.x++;
    point('pointerdown', 5, -4, 'pen');
    point('pointerup', 8, -4, 'pen');
    expect(walkTo).toHaveBeenCalledWith({ x: 99, y: 201, z: 6 });
    map.refresh();
    expect(map.center).toEqual(me);
    expect(map.el.querySelector<HTMLElement>('.minimap-floor')!.hidden).toBe(true);
    point('pointerdown'); point('pointerup');
    expect(walkTo).toHaveBeenLastCalledWith(me);
  });

  it('returns on a floor change, a teleport or Back to me', () => {
    const { map, me, point, tool } = make();
    for (const back of [() => me.z++, () => me.y += 300, () => tool('Back to me')]) {
      point('pointerdown'); point('pointerup', 6);
      expect(map.center.x).toBeLessThan(me.x);
      back();
      map.refresh();
      expect(map.center).toEqual(me);
    }
  });

  it('keeps the cross on the player and drops a drag in progress at the first step', () => {
    const { map, me, point, walkTo } = make();
    const cross = map.el.querySelector<HTMLElement>('.minimap-cross')!;
    point('pointerdown'); point('pointermove', 20);
    expect(parseFloat(cross.style.left)).toBeGreaterThan(50);
    point('pointermove', 100);
    expect(cross.hidden).toBe(true);
    me.y++;
    map.refresh();
    point('pointerup', 100);
    expect(map.center).toEqual(me);
    expect(cross.hidden).toBe(false);
    expect(cross.style.left).toBe('50%');
    expect(walkTo).not.toHaveBeenCalled();
  });

  it('opens only for a touch tap and ignores cancelled presses and the right button', () => {
    const { canvas, point, walkTo, openMap } = make();
    const finger = (type: string, x = 0) => point(type, x, 0, 'touch');
    finger('pointerdown'); finger('pointermove', 6); finger('pointerup');
    finger('pointerdown'); finger('pointercancel'); finger('pointerup');
    point('pointerdown', 0, 0, 'mouse', 2); point('pointerup', 0, 0, 'mouse', 2);
    expect(canvas.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true, bubbles: true }))).toBe(false);
    expect(openMap).not.toHaveBeenCalled();
    finger('pointerdown'); finger('pointerup', 5);
    expect(openMap).toHaveBeenCalledOnce();
    expect(walkTo).not.toHaveBeenCalled();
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
      const world = { playerX: 10, playerY: 20, playerZ: 7, tileRevision: 0, playerCreatureId: 0, knownTiles: () => [], getTile: () => undefined } as unknown as GameWorld;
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
  it('skips a timer repaint until the center or an explored colour changes', () => {
    vi.useFakeTimers();
    try {
      const ground = { id: 1, attrs: new Map([[DatAttr.MinimapColor, 24]]) } as unknown as ThingType;
      const stone = { id: 2, attrs: new Map([[DatAttr.MinimapColor, 86]]) } as unknown as ThingType;
      const tile = { x: 10, y: 20, z: 7, items: [{ id: 1 }] };
      const world = {
        playerX: 10, playerY: 20, playerZ: 7, playerCreatureId: 0, tileRevision: 0,
        knownTiles: () => [tile], getTile: (x: number, y: number) => (x === 10 && y === 20 ? tile : undefined),
      } as unknown as GameWorld & { playerX: number; tileRevision: number; onMapTileChanged?: (p: object, removed: boolean) => void };
      const binding = bindMinimap(world, () => new Map([[1, ground], [2, stone]]));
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
      // A tile change that leaves its minimap colour alone (a creature stepping on it) repaints nothing.
      world.tileRevision++;
      world.onMapTileChanged?.(tile, false);
      expect(repaints()).toBe(0);
      tile.items = [{ id: 2 }];
      world.onMapTileChanged?.(tile, false);
      expect(repaints()).toBe(1);
      expect(repaints()).toBe(0);
      binding.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('paints an explicitly emptied tile black but keeps one the server never resent', () => {
    vi.useFakeTimers();
    try {
      const ground = { id: 1, attrs: new Map([[DatAttr.MinimapColor, 24]]) } as unknown as ThingType;
      const tiles = new Map([['10,20', { x: 10, y: 20, z: 7, items: [{ id: 1 }] }], ['11,20', { x: 11, y: 20, z: 7, items: [{ id: 1 }] }]]);
      const world = {
        playerX: 10, playerY: 20, playerZ: 7, playerCreatureId: 0,
        knownTiles: () => tiles.values(), getTile: (x: number, y: number) => tiles.get(x + ',' + y),
      } as unknown as GameWorld & { onMapTileChanged?: (p: object, removed: boolean) => void };
      const binding = bindMinimap(world, () => new Map([[1, ground]]));
      vi.advanceTimersByTime(400);
      const colorAt = vi.fn();
      vi.spyOn(binding.minimap, 'refresh').mockImplementation(colorAt);
      // Gone from the live map without a removal: still explored, nothing to repaint.
      tiles.delete('11,20');
      world.onMapTileChanged?.({ x: 11, y: 20, z: 7 }, false);
      vi.advanceTimersByTime(400);
      expect(colorAt).not.toHaveBeenCalled();
      // The server emptied it: the colour changes to black.
      tiles.delete('10,20');
      world.onMapTileChanged?.({ x: 10, y: 20, z: 7 }, true);
      vi.advanceTimersByTime(400);
      expect(colorAt).toHaveBeenCalledTimes(1);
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
