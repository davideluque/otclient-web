// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { drawCreatures, showsMarker } from '../lib/render/creatures';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { DatAttr } from '../lib/dat';
import type { SpriteAtlas } from '../lib/spriteAtlas';
import { PicturePages } from '../lib/render/picturePages';

// lookType 0 skips sprite rendering, so no .dat/.spr fixtures are needed.
function creature(id: number, x: number, y: number, z = 7, health = 100): WorldCreature {
  return {
    id, name: 'Rat', x, y, z, direction: 2, health, speed: 220,
    outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0 },
  } as WorldCreature;
}

function worldWith(creatures: WorldCreature[]): GameWorld {
  const world = new GameWorld(new GameProtocol());
  world.playerCreatureId = 1;
  world.playerX = 100;
  world.playerY = 100;
  world.playerZ = 7;
  for (const c of creatures) {
    // @ts-expect-error private registry, same access the nameplate test uses
    world.creatures.set(c.id, c);
  }
  return world;
}

const markers = (layer: Container) =>
  layer.children.flatMap(child => child.children.filter(g => g.label === 'attack-target'));

function draw(world: GameWorld, targetId: number, followId = 0, atlas = {} as SpriteAtlas, markedId = 0): Container[] {
  const floors = [new Container(), new Container()];
  drawCreatures(
    world, atlas, new Map([[7, floors[0]], [6, floors[1]]]),
    new PicturePages(), new Map(), () => false, 1000, null, targetId,
    undefined, undefined, undefined, followId, markedId,
  );
  return floors;
}

describe('attack target marker', () => {
  it('outlines only the attacked creature', () => {
    const rat = creature(0x40000001, 101, 100);
    const wolf = creature(0x40000002, 102, 100);
    const [floor] = draw(worldWith([rat, wolf]), rat.id);
    const found = markers(floor);
    expect(found).toHaveLength(1);
    expect(found[0].parent?.children).toContain(found[0]);
    expect(found[0].getLocalBounds().x).toBeGreaterThanOrEqual(101 * 32);
    expect(found[0].getLocalBounds().x).toBeLessThan(102 * 32);
  });

  it('is a closed square of the whole tile, behind the body', () => {
    const rat = creature(0x40000001, 101, 100), [floor] = draw(worldWith([rat]), rat.id), [square] = markers(floor);
    const { x, y, width, height } = square.getLocalBounds();
    expect([x, y, width, height]).toEqual([101 * 32, 100 * 32, 32, 32]);
    expect(square.parent!.children[0]).toBe(square);
  });

  it('stays on the tile of a creature whose outfit or mount is drawn up and to the left', () => {
    const mage = { ...creature(0x40000001, 101, 100), outfit: { lookType: 130, head: 0, body: 0, legs: 0, feet: 0 } } as WorldCreature;
    const rat = creature(0x40000002, 101, 100);
    const thing = { attrs: new Map([[DatAttr.Displacement, { x: 8, y: 8 }]]), frameGroup: { width: 1, height: 1, spriteIds: [] } };
    const horse = { ...mage, outfit: { ...mage.outfit!, mount: 368 } } as WorldCreature;
    const horseThing = { ...thing, attrs: new Map([[DatAttr.Displacement, { x: 3, y: 5 }]]) };
    const atlas = { creatureIndex: new Map([[130, thing], [368, horseThing]]), get: () => undefined } as unknown as SpriteAtlas;
    const at = (c: WorldCreature) => markers(draw(worldWith([c]), c.id, 0, atlas)[0])[0].getLocalBounds();
    expect([at(mage), at(horse)].map(({ x, y }) => [x, y])).toEqual([[at(rat).x, at(rat).y], [at(rat).x, at(rat).y]]);
  });

  it('marks the followed creature in green, and never one creature twice', () => {
    const rat = creature(0x40000001, 101, 100), wolf = creature(0x40000002, 102, 100);
    const marks = (target: number, follow: number) => draw(worldWith([rat, wolf]), target, follow)[0].children
      .flatMap(child => child.children.map(({ label }) => label)).filter(label => label === 'followed' || label === 'attack-target');
    expect(marks(0, wolf.id)).toEqual(['followed']);
    expect(marks(rat.id, wolf.id).sort()).toEqual(['attack-target', 'followed']);
    expect(marks(rat.id, rat.id)).toEqual(['attack-target']);
  });

  it('gives the creature marked in the Battle list the white frame, also when it is the target', () => {
    const rat = creature(0x40000001, 101, 100), wolf = creature(0x40000002, 102, 100);
    const marks = (target: number, marked: number) => draw(worldWith([rat, wolf]), target, 0, undefined, marked)[0].children
      .flatMap(child => child.children.map(({ label }) => label)).filter(label => label === 'marked' || label === 'attack-target');
    expect(marks(rat.id, wolf.id).sort()).toEqual(['attack-target', 'marked']);
    expect(marks(rat.id, rat.id)).toEqual(['marked']);
  });

  it('draws nothing without a target', () => {
    const [floor] = draw(worldWith([creature(0x40000001, 101, 100)]), 0);
    expect(markers(floor)).toHaveLength(0);
  });

  it('drops the marker for a dead target, another floor, or a creature out of view', () => {
    const dead = creature(0x40000001, 101, 100, 7, 0);
    const above = creature(0x40000002, 101, 100, 6);
    const outside = creature(0x40000003, 110, 100);
    const world = worldWith([dead, above, outside]);
    for (const c of [dead, above, outside]) {
      expect(showsMarker(world, c, c.id)).toBe(false);
      expect(draw(world, c.id).flatMap(markers)).toHaveLength(0);
    }
    expect(showsMarker(world, creature(0x40000004, 108, 106), 0x40000004)).toBe(true);
  });
});
