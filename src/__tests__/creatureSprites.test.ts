// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Container, Sprite, Texture, type ContainerChild } from 'pixi.js';
import { CreatureSprites, drawCreatures } from '../lib/render/creatures';
import type { NameplateHandle } from '../lib/render/nameplate';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { ThingCategory, type ThingType } from '../lib/dat';
import type { SpriteAtlas } from '../lib/spriteAtlas';
import { WALK_FRAME_MS } from '../lib/render/effects';
import { getSpriteTexture } from '../lib/tileRenderer';
import { PicturePages } from '../lib/render/picturePages';

// No canvas here to measure text with: every letter is 6 pixels wide.
vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation((text = '') => (
  { width: text.length * 6, height: 13 } as CanvasTextMetrics
));

// Creature nodes persist between pose ticks. These tests pin that a reused
// node paints exactly what a freshly built one would.

const OUTFIT = 128;
const BIG = 200;
const ITEM = 1234;

function frameGroup(width: number, height: number, firstSprite: number) {
  const phases = 3;
  const dirs = 4;
  const count = phases * dirs * width * height;
  return {
    width, height, exactSize: 32, layers: 1,
    numPatternX: dirs, numPatternY: 1, numPatternZ: 1, animationPhases: phases,
    spriteIds: Array.from({ length: count }, (_, i) => firstSprite + i),
  };
}

const things = new Map<number, ThingType>([
  [OUTFIT, { id: OUTFIT, category: ThingCategory.Creature, attrs: new Map(), frameGroup: frameGroup(1, 1, 1) }],
  [BIG, { id: BIG, category: ThingCategory.Creature, attrs: new Map(), frameGroup: frameGroup(2, 2, 100) }],
]);
const item: ThingType = {
  id: ITEM, category: ThingCategory.Item, attrs: new Map(), frameGroup: { ...frameGroup(1, 1, 500), animationPhases: 1, numPatternX: 1 },
};
const layout = new Map<number, { page: number; x: number; y: number }>();
for (let id = 1; id < 600; id++) layout.set(id, { page: 0, x: (id % 64) * 32, y: Math.floor(id / 64) * 32 });
const atlas = {
  creatureIndex: things,
  datIndex: new Map([[ITEM, item]]),
  atlasTextures: { pages: new Map([[0, Texture.WHITE]]) },
  atlasPages: new Map(),
  layout,
  get: (id: number) => getSpriteTexture(id, { pages: new Map([[0, Texture.WHITE]]) }, layout),
} as unknown as SpriteAtlas;

function creature(id: number, x: number, y: number, over: Partial<WorldCreature> = {}): WorldCreature {
  return {
    id, name: `C${id}`, x, y, z: 7, direction: 2, health: 100, speed: 220,
    outfit: { lookType: OUTFIT, head: 0, body: 0, legs: 0, feet: 0 },
    ...over,
  } as WorldCreature;
}

function worldWith(creatures: WorldCreature[]): GameWorld {
  const world = new GameWorld(new GameProtocol());
  world.playerCreatureId = 1;
  world.playerX = 100;
  world.playerY = 100;
  world.playerZ = 7;
  for (const c of creatures) {
    // @ts-expect-error private registry, same access the nameplate tests use
    world.creatures.set(c.id, c);
  }
  return world;
}

/** Everything that decides the painted pixels, in paint order. */
function paint(node: ContainerChild): unknown {
  if (node instanceof Container && node.sortableChildren) node.sortChildren();
  const own = node instanceof Sprite
    ? { f: [node.texture.frame.x, node.texture.frame.y, node.texture.frame.width], src: node.texture.source.uid }
    : { label: node.label };
  return {
    ...own, x: node.x, y: node.y, z: node.zIndex, visible: node.visible, alpha: node.alpha,
    children: node.children.map(paint),
  };
}

function freshFloor(): Container {
  const floor = new Container();
  floor.sortableChildren = true;
  // A tile slot between two creature rows, as TileFloor adds them.
  const tile = new Container();
  tile.label = 'tile';
  tile.zIndex = (101 * 0x10000 + 100) * 3;
  floor.addChild(tile);
  return floor;
}

describe('CreatureSprites', () => {
  it('draws a creature near the northwest edge seven floors down and culls past the east and south edges', () => {
    // The ground shifts seven tiles southeast, placing (86, 88) at (93, 95).
    const rat = creature(2, 86, 88);
    const world = worldWith([rat, creature(3, 106, 100), creature(4, 100, 104)]);
    world.playerZ = 0;
    const floors = new Map([[7, new Container()]]);
    const drawn = drawCreatures(world, atlas, floors, new PicturePages(), new Map(), () => false, 0, null);
    expect(drawn.filter(m => m.isSprite).map(m => m.c)).toEqual([rat]);
  });

  it('keeps an idle creature node and its sprites across pose ticks', () => {
    const world = worldWith([creature(1, 100, 100), creature(2, 101, 100)]);
    const floor = freshFloor();
    const sprites = new CreatureSprites();
    const run = (now: number, moving: (c: WorldCreature) => boolean) =>
      drawCreatures(world, atlas, new Map([[7, floor]]), new PicturePages(), new Map(), moving, now, null, 0, sprites)
        .filter(m => m.isSprite).map(m => m.node);
    const [self, other] = run(0, () => false);
    const otherSprite = other.children[0];
    const selfSprite = self.children[0] as Sprite;
    const idleFrame = selfSprite.texture.frame.x;
    const [self2, other2] = run(WALK_FRAME_MS, c => c.id === 1);
    expect(self2).toBe(self);
    expect(other2).toBe(other);
    expect(other2.children[0]).toBe(otherSprite);
    // The walking creature is retextured in place.
    expect(self2.children[0]).toBe(selfSprite);
    expect(selfSprite.texture.frame.x).not.toBe(idleFrame);
    expect(floor.children.filter(c => c === self)).toHaveLength(1);
  });

  it('destroys the node of a creature that left view and rebuilds an outfit change', () => {
    const rat = creature(2, 101, 100);
    const world = worldWith([creature(1, 100, 100), rat]);
    const floor = freshFloor();
    const sprites = new CreatureSprites();
    const run = () => drawCreatures(world, atlas, new Map([[7, floor]]), new PicturePages(), new Map(), () => false, 0, null, 0, sprites);
    run();
    const ratNode = run().find(m => m.c.id === 2 && m.isSprite)!.node;
    rat.outfit = { lookType: BIG, head: 0, body: 0, legs: 0, feet: 0 };
    const bigNode = run().find(m => m.c.id === 2 && m.isSprite)!.node;
    expect(bigNode).toBe(ratNode);
    expect(bigNode.children).toHaveLength(4);
    rat.x = 140;
    run();
    expect(ratNode.destroyed).toBe(true);
    expect(sprites.size).toBe(1);
  });

  it('matches a fresh build through walking, turning, targeting, outfit and floor changes', () => {
    const creatures = [
      creature(1, 100, 100),
      creature(2, 101, 100),
      creature(3, 101, 100, { outfit: { lookType: BIG, head: 0, body: 0, legs: 0, feet: 0 } }),
      creature(4, 99, 101, { outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0, lookTypeEx: ITEM } }),
      creature(5, 98, 99, { outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0 } }),
    ];
    const world = worldWith(creatures);
    const kept = { floors: new Map([[7, freshFloor()], [6, freshFloor()]]), self: new Container() };
    const sprites = new CreatureSprites();
    const plates = new Map<number, NameplateHandle>();
    const steps: ((now: number) => void)[] = [
      () => {},
      () => { creatures[1].x = 102; creatures[1].lastMoveAt = 1; },
      () => { creatures[1].direction = 1; },
      () => { creatures[2].outfit = { lookType: OUTFIT, head: 0, body: 0, legs: 0, feet: 0 }; },
      () => { creatures[2].z = 6; },
      () => { creatures[3].outfit = { lookType: OUTFIT, head: 0, body: 0, legs: 0, feet: 0 }; },
      () => { creatures[0].y = 101; world.playerY = 101; },
      () => { creatures[2].z = 7; creatures[1].x = 101; },
      () => { creatures[4].outfit = { lookType: BIG, head: 0, body: 0, legs: 0, feet: 0 }; },
      () => { creatures[1].health = 0; },
      // A targeted creature with no body (marker only) gains one.
      () => { creatures[4].outfit = { lookType: 0, head: 0, body: 0, legs: 0, feet: 0 }; },
      () => { creatures[4].outfit = { lookType: OUTFIT, head: 0, body: 0, legs: 0, feet: 0 }; },
      () => { creatures[4].outfit = { lookType: 0, head: 0, body: 0, legs: 0, feet: 0, lookTypeEx: ITEM }; },
    ];
    let now = 0;
    for (const [i, step] of steps.entries()) {
      step(now);
      for (const target of [0, 2, 3, 5]) {
        now += WALK_FRAME_MS;
        const moving = (c: WorldCreature) => (c.id + i) % 2 === 0;
        drawCreatures(world, atlas, kept.floors, new PicturePages(), plates, moving, now, kept.self, target, sprites);
        const fresh = { floors: new Map([[7, freshFloor()], [6, freshFloor()]]), self: new Container() };
        drawCreatures(world, atlas, fresh.floors, new PicturePages(), new Map(), moving, now, fresh.self, target);
        for (const z of [7, 6]) {
          expect(paint(kept.floors.get(z)!), `step ${i} target ${target} z ${z}`).toEqual(paint(fresh.floors.get(z)!));
        }
        expect(paint(kept.self)).toEqual(paint(fresh.self));
      }
    }
  });

  it('touches the floor only when the draw order changes, and then paints like new', () => {
    const [self, other, third] = [creature(1, 100, 100), creature(2, 101, 100), creature(3, 101, 101)];
    const world = worldWith([self, other, third]);
    const floor = freshFloor(), sprites = new CreatureSprites(), plates = new Map<number, NameplateHandle>();
    /** Creature 1 glides: it is drawn `behind` rows north of its tile. */
    let behind = 0;
    const draw = (to: Container, by: CreatureSprites, now: number, names = plates) => drawCreatures(
      world, atlas, new Map([[7, to]]), new PicturePages(), names, () => true, now, null, 0, by, undefined,
      (c) => ({ x: c.x, y: c.id === 1 ? c.y - behind : c.y }),
    );
    draw(floor, sprites, 0);
    floor.sortChildren();
    const added = vi.spyOn(floor, 'addChild');
    // Other poses, and a step whose first half is drawn on the row it leaves.
    draw(floor, sprites, WALK_FRAME_MS);
    behind = 1;
    self.y = 101;
    draw(floor, sprites, 2 * WALK_FRAME_MS);
    expect(added).not.toHaveBeenCalled();
    expect(floor.sortDirty).toBe(false);

    // Below the tile, and onto a tile shared with another creature.
    behind = 0;
    other.y = 101;
    draw(floor, sprites, 3 * WALK_FRAME_MS);
    const fresh = freshFloor();
    draw(fresh, new CreatureSprites(), 3 * WALK_FRAME_MS, new Map());
    expect(paint(floor)).toEqual(paint(fresh));
  });
});
