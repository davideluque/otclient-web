// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { drawCreatures, showsAttackMarker } from '../lib/render/creatures';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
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

function draw(world: GameWorld, targetId: number): Container[] {
  const floors = [new Container(), new Container()];
  drawCreatures(
    world, {} as SpriteAtlas, new Map([[7, floors[0]], [6, floors[1]]]),
    new PicturePages(), new Map(), () => false, 1000, null, targetId,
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
      expect(showsAttackMarker(world, c, c.id)).toBe(false);
      expect(draw(world, c.id).flatMap(markers)).toHaveLength(0);
    }
    expect(showsAttackMarker(world, creature(0x40000004, 108, 106), 0x40000004)).toBe(true);
  });
});
