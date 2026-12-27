// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Container, type Text } from 'pixi.js';
import { healthBand } from '../lib/ui/tokens';
import { creatureDrawOrder } from '../lib/render/tileFloor';
import { CreatureSprites, drawCreatures, plateCenterX } from '../lib/render/creatures';
import type { NameplateHandle } from '../lib/render/nameplate';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { DatAttr } from '../lib/dat';
import { TILE_SIZE } from '../constants';
import type { SpriteAtlas } from '../lib/spriteAtlas';
import { PicturePages } from '../lib/render/picturePages';

// No canvas here to measure text with: every letter is 6 pixels wide.
vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation((text = '') => (
  { width: text.length * 6, height: 13 } as CanvasTextMetrics
));

/**
 * Nameplates land in the dedicated top layer, above the light overlay, so
 * that night does not darken them (#762). Under a drawn upper floor a plate
 * stays with its own floor, so roofs keep hiding it. The self plate never
 * does: under a stairwell opening the floor-above ground paints exactly
 * where it hangs, which hid the player's own name after descending.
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
    world: GameWorld, floorLayer: Container, plateLayer: Container | null,
    nameplates = new Map<number, NameplateHandle>(),
  ) => {
    drawCreatures(
      world,
      {} as SpriteAtlas,
      new Map([[8, floorLayer]]),
      new PicturePages(),
      nameplates,
      () => false,
      1000,
      plateLayer,
    );
    return nameplates;
  };

  it('keeps bars for self, other players, monsters and unclassified creatures', () => {
    const ids = [1, 0x10000002, 0x40000001, 2];
    const world = worldWith(ids.map((id, i) => ({ ...creature(id, 'A', 50 + i, 60, 8), health: 20 })));
    const plates = draw(world, new Container(), null);
    for (const id of ids) {
      const [name, bar] = plates.get(id)!.container.children;
      expect(bar.visible).toBe(true);
      expect(name.y).toBe(-2);
      expect((name as Text).style.fill).toBe(healthBand.red);
    }
  });

  it('shows only a lower green name for an NPC and updates the cached plate when its kind changes', () => {
    const npc = creature(0x80000001, 'A', 50, 60, 8);
    npc.health = 20;
    npc.skull = 'Red';
    npc.shield = 'Member';
    const world = worldWith([npc]);
    const floor = new Container();
    const plates = draw(world, floor, null);
    const plate = plates.get(npc.id)!;
    const [name, bar] = plate.container.children;
    expect(plate.container.children.filter(child => child.visible)).toEqual([name]);
    expect(name.y).toBe(4);
    expect((name as Text).style.fill).toBe(healthBand.brightGreen);
    expect(plate.halfWidth()).toBe(name.width / 2);

    world.playerCreatureId = npc.id;
    draw(world, floor, null, plates);
    expect(bar.visible).toBe(true);
    expect(name.y).toBe(-2);
    expect((name as Text).style.fill).toBe(healthBand.red);
    expect(plate.container.children).toHaveLength(4);

    world.playerCreatureId = 1;
    draw(world, floor, null, plates);
    expect(plate.container.children.filter(child => child.visible)).toEqual([name]);
    expect(name.y).toBe(4);
  });

  it('parents every plate in the open into the top layer', () => {
    const world = worldWith([
      creature(1, 'Player', 50, 60, 8),
      creature(2, 'An NPC', 52, 60, 8),
    ]);
    const floorLayer = new Container();
    const plateLayer = new Container();
    const nameplates = draw(world, floorLayer, plateLayer);

    expect(nameplates.get(1)?.container.parent).toBe(plateLayer);
    expect(nameplates.get(2)?.container.parent).toBe(plateLayer);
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

describe('drawCreatures under a drawn upper floor', () => {
  const ROOF = 500, BIG_ROOF = 501;
  const atlas = {
    datIndex: new Map([[ROOF, 1], [BIG_ROOF, 2]].map(([id, size]) => [id, { attrs: new Map(), frameGroup: { width: size, height: size } }])),
    creatureIndex: new Map([[128, {
      attrs: new Map([[DatAttr.Displacement, { x: 8, y: 8 }]]),
      frameGroup: { width: 1, height: 1, layers: 1, numPatternX: 4, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [] },
    }]]),
  } as unknown as SpriteAtlas;

  // The NPC stands on (54, 60, 8); a tile on floor 7 is drawn one tile up and left of its own place.
  function plateParent(roof: { x: number; y: number; id: number } | null, npcId = 2, drawn = [8, 7],
    { name = 'Rat', lookType = 0, drawnAt = { x: 54, y: 60 } } = {}) {
    const npc = creature(npcId, name, 54, 60, 8);
    npc.outfit!.lookType = lookType;
    const world = worldWith([creature(1, 'Player', 50, 60, 8), npc]);
    if (roof) {
      // @ts-expect-error private store
      world.tiles.set({ x: roof.x, y: roof.y, z: 7, items: [{ id: roof.id }], creatures: [], things: [] });
    }
    const layers = new Map(drawn.map((z) => [z, new Container()]));
    const plateLayer = new Container();
    const sprites = new CreatureSprites();
    const plates = new Map<number, NameplateHandle>();
    drawCreatures(world, atlas, layers, new PicturePages(), plates, () => false, 1000, plateLayer, 2, sprites,
      undefined, (c) => (c.id === npcId ? drawnAt : c));
    const marker = plateLayer.children.find((child) => child.label === 'attack-target');
    const top = plates.get(npcId)!.container.parent === plateLayer;
    // The marker of the attacked creature goes where its name goes.
    if (npcId === 2) expect(marker !== undefined).toBe(top);
    sprites.destroy();
    expect(marker?.destroyed ?? true).toBe(true);
    return top ? 'top' : 'floor';
  }

  it('keeps the plate with its floor when a roof covers the creature or its name', () => {
    expect(plateParent({ x: 55, y: 61, id: ROOF })).toBe('floor'); // over the body
    expect(plateParent({ x: 55, y: 60, id: ROOF })).toBe('floor'); // over the name
  });

  it('shows the plate on top beside a roof, and when that roof is not drawn', () => {
    expect(plateParent(null)).toBe('top');
    expect(plateParent({ x: 56, y: 61, id: ROOF })).toBe('top');
    expect(plateParent({ x: 55, y: 62, id: ROOF })).toBe('top');
    expect(plateParent({ x: 54, y: 61, id: ROOF })).toBe('top');
    expect(plateParent({ x: 55, y: 61, id: ROOF }, 2, [8])).toBe('top');
  });

  it('counts how far a large roof piece reaches up and left', () => {
    expect(plateParent({ x: 56, y: 62, id: BIG_ROOF })).toBe('floor');
    expect(plateParent({ x: 57, y: 61, id: BIG_ROOF })).toBe('top');
  });

  it('keeps the plate with its floor until the drawn body has left the roof', () => {
    const roof = { x: 54, y: 61, id: ROOF }; // drawn over (53, 60), west of the NPC
    const walking = (x: number) => plateParent(roof, 2, [8, 7], { drawnAt: { x, y: 60 } });
    expect(walking(53)).toBe('floor'); // the server moved it, the step is not drawn yet
    expect(walking(53.9)).toBe('floor');
    expect(walking(54)).toBe('top');
    // Walking in, it is covered from the first step on.
    expect(plateParent({ x: 55, y: 61, id: ROOF }, 2, [8, 7], { drawnAt: { x: 53.1, y: 60 } })).toBe('floor');
  });

  it('counts how far the name and the bar reach over the tiles beside them', () => {
    const named = (x: number, name: string, lookType = 0) =>
      plateParent({ x, y: 60, id: ROOF }, 2, [8, 7], { name, lookType });
    const long = 'A creature with a long name';
    expect(named(54, 'Rat')).toBe('top');
    expect(named(56, 'Rat')).toBe('top');
    expect(named(54, long)).toBe('floor');
    expect(named(56, long)).toBe('floor');
    // Outfit 128 is displaced by 8 pixels, and the whole plate with it: the bar reaches west.
    expect(named(54, 'Rat', 128)).toBe('floor');
    expect(named(56, 'Rat', 128)).toBe('top');
  });

  it('always shows the own plate on top', () => {
    expect(plateParent({ x: 55, y: 61, id: ROOF }, 1)).toBe('top');
  });
});

describe('drawCreatures nameplates on other floors', () => {
  const drawFloors = (world: GameWorld, nameplates = new Map<number, NameplateHandle>()) => {
    const layers = new Map([[7, new Container()], [8, new Container()], [9, new Container()]]);
    drawCreatures(world, {} as SpriteAtlas, layers, new PicturePages(), nameplates, () => false, 1000, new Container());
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
    drawCreatures(world, atlas, new Map([[8, new Container()]]), new PicturePages(), nameplates, () => false, 1000, new Container());
    expect(nameplates.get(1)?.container.x).toBe(tileCentre - 8);
    expect(nameplates.get(2)?.container.x).toBe(52.5 * TILE_SIZE);
  });
});
