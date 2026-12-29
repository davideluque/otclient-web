// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { Container, RenderTexture, Texture, type Application } from 'pixi.js';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/8.6/GameProtocol';
import { bindRenderer } from '../lib/jamera/renderer';
import type { SpriteAtlas } from '../lib/spriteAtlas';
import { buildIlluminationOverlay, collectTileLights, computeAmbient, creatureLightSource, gatherLights, LightSpritePool, lightContentKey, tibiaColorToHex } from '../lib/lighting';
import type { TileSource } from '../lib/tileRenderer';
import { DatAttr, ThingCategory } from '../lib/dat';
import { GameWorld } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { TileMap } from '../lib/tileMap';
import type { ThingType, FrameGroup } from '../lib/dat';
import type { OtbFile } from '../lib/otb';
import type { OtbmFile } from '../lib/otbm';

function emptyFrameGroup(): FrameGroup {
  return {
    width: 1,
    height: 1,
    exactSize: 32,
    layers: 1,
    numPatternX: 1,
    numPatternY: 1,
    numPatternZ: 1,
    animationPhases: 1,
    spriteIds: [1],
  };
}

function thing(id: number, attrs: ThingType['attrs'] = new Map()): ThingType {
  return { id, category: ThingCategory.Item, attrs, frameGroup: emptyFrameGroup() };
}

describe('tibiaColorToHex', () => {
  it('maps the 0 index to black', () => {
    expect(tibiaColorToHex(0)).toBe(0x000000);
  });

  it('maps the max index to white', () => {
    expect(tibiaColorToHex(215)).toBe(0xffffff);
  });

  it('decodes the 6x6x6 palette cube', () => {
    // index = r*36 + g*6 + b, each component in 0..5 mapped to step*51
    // index 1 → b=1 → (0, 0, 51)
    expect(tibiaColorToHex(1)).toBe(0x000033);
    // index 6 → g=1 → (0, 51, 0)
    expect(tibiaColorToHex(6)).toBe(0x003300);
    // index 36 → r=1 → (51, 0, 0)
    expect(tibiaColorToHex(36)).toBe(0x330000);
    // index 206 → r=5, g=4, b=2 → (255, 204, 102)
    expect(tibiaColorToHex(206)).toBe(0xffcc66);
  });

  it('clamps out-of-range indices', () => {
    expect(tibiaColorToHex(-5)).toBe(0x000000);
    expect(tibiaColorToHex(999)).toBe(0xffffff);
  });
});

describe('creatureLightSource', () => {
  it('uses the interpolated render position instead of the confirmed tile', () => {
    const creature = { x: 11, y: 20, lightLevel: 6, lightColor: 206 };
    expect(creatureLightSource(creature, { x: 10.25, y: 20 })).toEqual({
      x: 10.25,
      y: 20,
      intensity: 6,
      color: tibiaColorToHex(206),
    });
  });
});

describe('gatherLights', () => {
  const otb: OtbFile = {
    version: { version: 1, majorVersion: 1, minorVersion: 1, buildNumber: 1, csdVersion: '' },
    items: [],
    serverToClient: new Map([
      [100, 200], // torch server id 100 → client id 200
      [101, 201], // lamp server id 101 → client id 201
      [102, 202], // non-emitter server id 102 → client id 202
    ]),
    serverIdToFlags: new Map(),
  };

  const datIndex = new Map<number, ThingType>([
    [200, thing(200, new Map([[DatAttr.Light, { intensity: 7, color: 206 }]]))],
    [201, thing(201, new Map([[DatAttr.Light, { intensity: 3, color: 215 }]]))],
    [202, thing(202)], // no light
  ]);

  function makeTileMap(items: { x: number; y: number; z?: number; serverIds: number[] }[]): TileMap {
    const otbm: OtbmFile = {
      header: { version: 1, width: 1, height: 1, majorVersionItems: 1, minorVersionItems: 1 },
      tiles: items.map(t => ({
        position: { x: t.x, y: t.y, z: t.z ?? 7 },
        flags: 0,
        items: t.serverIds.map(id => ({ id })),
      })),
      towns: [],
    };
    return new TileMap(otbm, otb);
  }

  it('emits a light for each emitting item in the visible region', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, serverIds: [100] },
      { x: 6, y: 5, serverIds: [101] },
    ]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, 7)];
    expect(lights).toHaveLength(2);
    expect(lights[0]).toMatchObject({ x: 5, y: 5, intensity: 7, color: tibiaColorToHex(206) });
    expect(lights[1]).toMatchObject({ x: 6, y: 5, intensity: 3, color: tibiaColorToHex(215) });
  });

  it('lets a lamp on a table glow where it is drawn', () => {
    const table = new Map(datIndex).set(202, thing(202, new Map([[DatAttr.Elevation, 16]])));
    const tm = makeTileMap([{ x: 5, y: 5, serverIds: [102, 100] }]);
    expect([...gatherLights(tm, table, 0, 0, 10, 10, 7)]).toMatchObject([{ x: 4.5, y: 4.5 }]);
  });

  it('skips non-emitting items and items with zero intensity', () => {
    const zeroIntensityIndex = new Map(datIndex);
    zeroIntensityIndex.set(200, thing(200, new Map([[DatAttr.Light, { intensity: 0, color: 100 }]])));
    const tm = makeTileMap([{ x: 1, y: 1, serverIds: [100, 102] }]);
    const lights = [...gatherLights(tm, zeroIntensityIndex, 0, 0, 5, 5, 7)];
    expect(lights).toHaveLength(0);
  });

  it('ignores tiles outside the visible region', () => {
    const tm = makeTileMap([
      { x: 1, y: 1, serverIds: [100] },
      { x: 50, y: 50, serverIds: [100] },
    ]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, 7)];
    expect(lights).toHaveLength(1);
    expect(lights[0]).toMatchObject({ x: 1, y: 1 });
  });

  it('ignores tiles on a different floor', () => {
    const tm = makeTileMap([{ x: 1, y: 1, serverIds: [100] }]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, 6)];
    expect(lights).toHaveLength(0);
  });

  it('emits multiple lights when a tile stacks several emitters', () => {
    const tm = makeTileMap([{ x: 2, y: 2, serverIds: [100, 101] }]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, 7)];
    expect(lights).toHaveLength(2);
    expect(lights.map(l => l.intensity).sort()).toEqual([3, 7]);
  });

  it('shifts off-camera-floor sources to their screen cell when cameraZ is given', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, z: 7, serverIds: [100] }, // camera floor — unshifted
      { x: 6, y: 5, z: 6, serverIds: [101] }, // one above — one tile north-west
      { x: 4, y: 4, z: 8, serverIds: [100] }, // one below — one tile south-east
    ]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, [7, 6, 8], 7)];
    expect(lights).toHaveLength(3);
    expect(lights[0]).toMatchObject({ x: 5, y: 5 });
    expect(lights[1]).toMatchObject({ x: 5, y: 4 });
    expect(lights[2]).toMatchObject({ x: 5, y: 5 });
  });

  it('merges every listed floor into one gather — a torch upstairs lights the view', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, z: 7, serverIds: [100] },
      { x: 6, y: 5, z: 6, serverIds: [101] }, // the floor above the player
    ]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, [7, 6])];
    expect(lights).toHaveLength(2);
    expect(lights.map(l => l.intensity).sort()).toEqual([3, 7]);
  });

  it('stays per-floor-accurate: unlisted floors contribute nothing', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, z: 7, serverIds: [100] },
      { x: 5, y: 6, z: 8, serverIds: [100] }, // underground — never drawn above ground
    ]);
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, [7, 6, 5])];
    expect(lights).toHaveLength(1);
    expect(lights[0]).toMatchObject({ x: 5, y: 5 });
  });

  it('a roof-culled drawn set gathers only the remaining floors', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, z: 7, serverIds: [100] },
      { x: 6, y: 5, z: 6, serverIds: [101] },
    ]);
    // Indoors: firstVisible === playerZ, the drawn set collapses to [7].
    const lights = [...gatherLights(tm, datIndex, 0, 0, 10, 10, [7])];
    expect(lights).toHaveLength(1);
    expect(lights[0]).toMatchObject({ x: 5, y: 5, intensity: 7 });
  });

  it('the plain-number form still gathers a single floor (offline viewer)', () => {
    const tm = makeTileMap([
      { x: 5, y: 5, z: 7, serverIds: [100] },
      { x: 6, y: 5, z: 6, serverIds: [101] },
    ]);
    expect([...gatherLights(tm, datIndex, 0, 0, 10, 10, 7)]).toHaveLength(1);
  });
});

describe('tile light caching', () => {
  it('rebuilds the mask and overlay on return even when the light has not changed', () => {
    const world = new GameWorld(new GameProtocol());
    world.worldLight.level = 40;
    const render = vi.fn(), masks = new Set<HTMLCanvasElement>();
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return { createRadialGradient: () => { masks.add(this); return { addColorStop() {} }; }, fillRect() {} } as never;
    });
    const app = { stage: new Container(), screen: { width: 800, height: 600 }, renderer: { render }, render: vi.fn() } as unknown as Application;
    const stop = bindRenderer(world, { datIndex: new Map() } as SpriteAtlas, app);
    try {
      world.onChange?.();
      expect(render).toHaveBeenCalledOnce();
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      expect(masks.size).toBe(2);
      expect(render).toHaveBeenCalledTimes(2);
      expect(render.mock.calls[1][0].target).toBe(render.mock.calls[0][0].target);
      world.onChange?.();
      expect(render).toHaveBeenCalledTimes(2);
    } finally { stop(); context.mockRestore(); }
  });

  const datIndex = new Map<number, ThingType>([
    [200, thing(200, new Map([[DatAttr.Light, { intensity: 7, color: 206 }]]))],
  ]);

  it('keeps covered, raised and just-outside lamps in the same order as the full scan, including edits', () => {
    const world = new GameWorld(new GameProtocol());
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    const put = (x: number, y: number, z: number, ...ids: number[]) => {
      const items = ids.map(id => ({ id }));
      // @ts-expect-error Seed through the live map ingestion path.
      world.setTile({ x, y, z, items, creatures: [], things: items.map(item => ({ kind: 'item', item })) });
    };
    put(20, 20, 0, 201);
    put(13, 13, 7, 200, 202); // Down items arrive in reverse paint order.
    const types = new Map(datIndex);
    types.set(201, thing(201, new Map([[DatAttr.FullGround, true]])));
    types.set(202, thing(202, new Map([[DatAttr.Elevation, 16]])));
    world.setDatIndex(types);
    put(6, 13, 7, 200); // Seven tiles west of the screen after projection.
    const lights = (source: TileSource) => collectTileLights(source, types, 20, 20, 22, 22, [7, 0], 0);
    expect(lights(world.lightTiles)).toEqual(lights(world));
    expect(lights(world.lightTiles).map(l => [l.x, l.y])).toEqual([[13, 20], [19.5, 19.5]]);
    put(6, 13, 7, 201);
    expect(lights(world.lightTiles)).toEqual(lights(world));
    const out = new OutputPacket();
    out.addU8(0x69);
    out.addU16(13); out.addU16(13); out.addU8(7);
    out.addU16(0xff00);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    expect(lights(world.lightTiles)).toEqual([]);
  });
  const source = (tiles: { x: number; y: number }[], scans: number[] = []): TileSource => ({
    *tilesInRegion(x1, y1, x2, y2, z) {
      scans.push(z);
      for (const t of tiles) {
        if (t.x >= x1 && t.x <= x2 && t.y >= y1 && t.y <= y2) yield { x: t.x, y: t.y, z, flags: 0, items: [{ clientId: 200 }] };
      }
    },
  });

  it('collects lights whose bubble reaches the region, not beyond it', () => {
    const lights = collectTileLights(source([{ x: -7, y: 5 }, { x: -8, y: 5 }, { x: 17, y: 17 }]), datIndex, 0, 0, 10, 10, 7);
    expect(lights.map(l => [l.x, l.y])).toEqual([[-7, 5], [17, 17]]);
  });

  it('builds the overlay from a supplied tile light list without scanning tiles', () => {
    const scans: number[] = [];
    const rendered: number[] = [];
    const app = { renderer: { render: ({ container }: { container: { children: unknown[] } }) => rendered.push(container.children.length) } } as unknown as Application;
    const cached = collectTileLights(source([{ x: 2, y: 2 }, { x: 3, y: 3 }]), datIndex, 0, 0, 10, 10, 7);
    buildIlluminationOverlay(app, source([], scans), datIndex, Texture.WHITE, RenderTexture.create({ width: 1, height: 1 }),
      new LightSpritePool(), 0, 0, 10, 10, [7], { ambientColor: 0x404868, enabled: true, tileLights: cached });
    expect(scans).toEqual([]);
    expect(rendered).toEqual([3]); // ambient fill + two cached bubbles
  });
});

describe('computeAmbient', () => {
  it('0% is dark even when the server reports full daylight', () => {
    expect(computeAmbient(255, 215, 0)).toBe(0x000000);
  });

  it('100% preserves daylight and reaches black at level zero', () => {
    expect(computeAmbient(255, 215, 100)).toBe(0xffffff);
    expect(computeAmbient(128, 215, 100)).toBe(0x8e93a5);
    expect(computeAmbient(0, 215, 100)).toBe(0x000000);
  });

  it('scales the server light at intermediate brightness', () => {
    expect(computeAmbient(255, 215, 50)).toBe(0x808080);
    expect(computeAmbient(128, 215, 50)).toBe(0x474a53);
  });
});

describe('lightContentKey', () => {
  const torch = { x: 5, y: 6, intensity: 4, color: 0xffcc00 };
  const glow = { x: 7.25, y: 6, intensity: 2, color: 0xffffff };
  const key = (ambient: number, tiles: typeof torch[], extra: typeof torch[], x1 = 0) =>
    lightContentKey(ambient, x1, 0, 20, 15, tiles, extra);

  it('matches when the ambient, region and every source are the same', () => {
    expect(key(0x333333, [torch], [glow])).toBe(key(0x333333, [{ ...torch }], [{ ...glow }]));
  });

  it('matches when the region and every source shift together', () => {
    const shifted = (l: typeof torch) => ({ ...l, x: l.x + 3, y: l.y - 2 });
    expect(lightContentKey(0x333333, 3, -2, 23, 13, [shifted(torch)], [shifted(glow)]))
      .toBe(key(0x333333, [torch], [glow]));
    expect(key(0x333333, [], [], 3)).toBe(lightContentKey(0x333333, 0, 0, 17, 15, [], []));
  });

  it('changes with the ambient color, the region size, a source or a shift of the region alone', () => {
    const base = key(0x333333, [torch], [glow]);
    expect(key(0x444444, [torch], [glow])).not.toBe(base);
    expect(lightContentKey(0x333333, 0, 0, 21, 15, [torch], [glow])).not.toBe(base);
    expect(key(0x333333, [torch], [{ ...glow, x: 7.5 }])).not.toBe(base);
    expect(key(0x333333, [{ ...torch, color: 0 }], [glow])).not.toBe(base);
    expect(key(0x333333, [], [torch, glow])).not.toBe(key(0x333333, [torch], [glow]));
    expect(lightContentKey(0x333333, 1, 0, 21, 15, [torch], [glow])).not.toBe(base);
  });
});
