// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { creatureDrawOrder } from '../lib/render/tileFloor';
import { drawCreatures, plateCenterX } from '../lib/render/creatures';
import type { NameplateHandle } from '../lib/render/nameplate';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { DatAttr } from '../lib/dat';
import { TILE_SIZE } from '../constants';
import type { SpriteAtlas } from '../lib/spriteAtlas';

/**
 * The self nameplate must land in the dedicated top layer (drawn above
 * the above-floor tiles), not the per-floor container — standing under
 * a stairwell opening, the floor-above ground paints exactly where the
 * plate hangs, which hid the player's own name after descending.
 * Everyone else's plate stays per-floor so roofs keep hiding them.
 */

// lookType 0 skips sprite rendering before the atlas is touched, so the
// plate parenting logic runs without real .dat/.spr fixtures.
function creature(id: number, name: string, x: number, y: number, z: number): WorldCreature {
  return {
    id, name, x, y, z,
    direction: 2, health: 100, speed: 220,
    outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0 },
  } as WorldCreature;
}

function worldWith(creatures: WorldCreature[]): GameWorld {
  const world = new GameWorld(new GameProtocol());
  world.playerCreatureId = 1;
  world.playerX = 50;
  world.playerY = 60;
  world.playerZ = 8;
  for (const c of creatures) {
    // @ts-expect-error private registry, same access the smoothWalk test uses
    world.creatures.set(c.id, c);
  }
  return world;
}

describe('drawCreatures nameplate parenting', () => {
  const draw = (
    world: GameWorld, floorLayer: Container, selfPlateLayer: Container | null,
    nameplates = new Map<number, NameplateHandle>(),
  ) => {
    drawCreatures(
      world,
      {} as SpriteAtlas,
      new Map([[8, floorLayer]]),
      new Map(),
      nameplates,
      () => false,
      1000,
      selfPlateLayer,
    );
    return nameplates;
  };

  it('parents the SELF plate into the top layer, others per-floor', () => {
    const world = worldWith([
      creature(1, 'Player', 50, 60, 8),
      creature(2, 'An NPC', 52, 60, 8),
    ]);
    const floorLayer = new Container();
    const selfPlateLayer = new Container();
    const nameplates = draw(world, floorLayer, selfPlateLayer);

    expect(nameplates.get(1)?.container.parent).toBe(selfPlateLayer);
    expect(nameplates.get(2)?.container.parent).toBe(floorLayer);
  });

  it('keeps a sprite-less NPC plate behind the southern row after a redraw', () => {
    const world = worldWith([creature(2, 'An NPC', 50, 60, 8)]);
    const floor = new Container();
    floor.sortableChildren = true;
    const southernTile = new Container();
    southernTile.zIndex = creatureDrawOrder(60, 0xffff) + 1;
    floor.addChild(southernTile);
    const plates = draw(world, floor, null);
    const plate = plates.get(2)!.container;
    floor.sortChildren();
    expect(floor.children).toEqual([plate, southernTile]);
    draw(world, floor, null, plates);
    floor.sortChildren();
    expect(floor.children).toEqual([plate, southernTile]);
  });

  it('falls back to per-floor parenting when no top layer exists', () => {
    const world = worldWith([creature(1, 'Player', 50, 60, 8)]);
    const floorLayer = new Container();
    const nameplates = draw(world, floorLayer, null);

    expect(nameplates.get(1)?.container.parent).toBe(floorLayer);
  });
});

describe('drawCreatures nameplates on other floors', () => {
  const drawFloors = (world: GameWorld, nameplates = new Map<number, NameplateHandle>()) => {
    const layers = new Map([[7, new Container()], [8, new Container()], [9, new Container()]]);
    drawCreatures(world, {} as SpriteAtlas, layers, new Map(), nameplates, () => false, 1000, new Container());
    return nameplates;
  };

  it('names only creatures on the player\'s own floor, as in Tibia', () => {
    const world = worldWith([
      creature(1, 'Player', 50, 60, 8),
      creature(2, 'Rat on my floor', 52, 60, 8),
      creature(3, 'Rat one floor up', 51, 59, 7),
      creature(4, 'Rat one floor down', 53, 61, 9),
    ]);
    const plates = drawFloors(world);
    expect([...plates.keys()].sort()).toEqual([1, 2]);
  });

  it('drops a plate when its creature leaves the player\'s floor, and restores it on return', () => {
    const rat = creature(2, 'Rat', 52, 60, 8);
    const world = worldWith([creature(1, 'Player', 50, 60, 8), rat]);
    const plates = drawFloors(world);
    const first = plates.get(2)!.container;
    rat.z = 7;
    drawFloors(world, plates);
    expect(plates.has(2)).toBe(false);
    expect(first.destroyed).toBe(true);
    rat.z = 8;
    drawFloors(world, plates);
    expect(plates.has(2)).toBe(true);
  });
});

describe('plateCenterX', () => {
  const thing = (displacement?: { x: number; y: number }, width = 1) => ({
    attrs: new Map(displacement ? [[DatAttr.Displacement, displacement]] : []),
    frameGroup: { width, height: width, layers: 1, numPatternX: 4, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [] },
  });
  const atlas = {
    creatureIndex: new Map<number, unknown>([
      [128, thing({ x: 8, y: 8 })], // 7.6 player outfit: displaced 1x1
      [135, thing()], // 1x1 with no displacement
      [200, thing(undefined, 2)], // 2x2, no displacement
    ]),
  } as unknown as SpriteAtlas;
  const at = (lookType: number) => ({
    ...creature(1, 'Player', 50, 60, 8), outfit: { lookType, head: 0, body: 0, legs: 0, feet: 0 },
  });
  const tileCentre = 50.5 * TILE_SIZE;

  it('centres on the tile for an undisplaced 1x1 and a 2x2 anchor', () => {
    expect(plateCenterX(at(135), atlas)).toBe(tileCentre);
    expect(plateCenterX(at(200), atlas)).toBe(tileCentre);
  });

  it('shifts left by the dat displacement, as the sprite (tile minus displacement) does', () => {
    expect(plateCenterX(at(128), atlas)).toBe(tileCentre - 8);
  });

  it('falls back to the tile centre for an unknown or invisible outfit', () => {
    expect(plateCenterX(at(999), atlas)).toBe(tileCentre);
    expect(plateCenterX(at(0), atlas)).toBe(tileCentre);
  });

  it('follows the item displacement for an item-look creature (lookType 0 + lookTypeEx)', () => {
    const itemAtlas = {
      ...atlas,
      datIndex: new Map<number, unknown>([[1959, thing({ x: 8, y: 8 })], [1740, thing()]]),
    } as unknown as SpriteAtlas;
    const look = (lookTypeEx: number) => ({
      ...creature(1, 'Mimic', 50, 60, 8), outfit: { lookType: 0, lookTypeEx, head: 0, body: 0, legs: 0, feet: 0 },
    });
    expect(plateCenterX(look(1959), itemAtlas)).toBe(tileCentre - 8);
    expect(plateCenterX(look(1740), itemAtlas)).toBe(tileCentre);
    expect(plateCenterX(look(4242), itemAtlas)).toBe(tileCentre);
  });

  it('drawCreatures puts the plate over the displaced body, not the tile', () => {
    const world = worldWith([at(128), { ...at(135), id: 2, x: 52 }]);
    const nameplates = new Map<number, NameplateHandle>();
    drawCreatures(world, atlas, new Map([[8, new Container()]]), new Map(), nameplates, () => false, 1000, new Container());
    expect(nameplates.get(1)?.container.x).toBe(tileCentre - 8);
    expect(nameplates.get(2)?.container.x).toBe(52.5 * TILE_SIZE);
  });
});
