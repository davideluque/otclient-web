// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { drawCreatures } from '../lib/render/creatures';
import { createNameplate, UNDER_BAR } from '../lib/render/nameplate';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { parseCreatureOutfit } from '../lib/net/7.6/creatureParser';
import { ThingCategory, type ThingType } from '../lib/dat';
import type { SpriteAtlas } from '../lib/spriteAtlas';
import type { NameplateHandle } from '../lib/render/nameplate';
import { PicturePages } from '../lib/render/picturePages';

const labels = (c: Container) => c.children.map(child => child.label);

describe('nameplate skull and shield icons', () => {
  it('draws the shield from the middle of the bar and the skull right of it, both under the bar, and removes them on update', () => {
    const plate = createNameplate('Rat', 100, { skull: 'Red', shield: 'Member' });
    expect(labels(plate.container)).toContain('skull-icon');
    expect(labels(plate.container)).toContain('shield-icon');
    const skull = plate.container.children.find(c => c.label === 'skull-icon')!;
    const shield = plate.container.children.find(c => c.label === 'shield-icon')!;
    // The original: 12 of the bar's 31 pixels from one to the other, one pixel below the bar.
    expect(shield.x).toBe(0);
    expect(skull.x).toBeCloseTo(12 * 27 / 31);
    expect(shield.x + shield.width).toBeLessThan(skull.x);
    expect([skull.y, shield.y].every(y => y > 4 && y < 5)).toBe(true);
    // Each keeps its place without the other.
    expect(createNameplate('Rat', 100, { skull: 'Red' }).container.children.find(c => c.label === 'skull-icon')!.x).toBe(skull.x);
    // A controller's button under the same bar stays clear of them.
    expect(UNDER_BAR.right).toBeLessThan(shield.x);

    plate.update('Rat', 100, { skull: 'Red' });
    expect(labels(plate.container)).toContain('skull-icon');
    expect(labels(plate.container)).not.toContain('shield-icon');

    plate.update('Rat', 100, {});
    expect(labels(plate.container)).not.toContain('skull-icon');
  });

  it('redraws the skull when its colour changes', () => {
    const plate = createNameplate('Rat', 100, { skull: 'White' });
    const before = plate.container.children.find(c => c.label === 'skull-icon');
    plate.update('Rat', 100, { skull: 'Red' });
    const after = plate.container.children.find(c => c.label === 'skull-icon');
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  it('draws the 8.x black skull', () => {
    const plate = createNameplate('Rat', 100, { skull: 'Black' });
    expect(labels(plate.container)).toContain('skull-icon');
  });

    it('has no icons without markers', () => {
    expect(labels(createNameplate('Rat', 100).container)).not.toContain('skull-icon');
  });
});

function worldWith(creature: WorldCreature): GameWorld {
  const world = new GameWorld(new GameProtocol());
  world.playerCreatureId = 1;
  world.playerX = 100;
  world.playerY = 100;
  world.playerZ = 7;
  // @ts-expect-error private registry, same access the other creature tests use
  world.creatures.set(creature.id, creature);
  return world;
}

function base(over: Partial<WorldCreature>): WorldCreature {
  return {
    id: 0x40000001, name: 'Rat', x: 101, y: 100, z: 7, direction: 2, health: 100, speed: 220,
    outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0 },
    ...over,
  } as WorldCreature;
}

describe('drawCreatures marker icons', () => {
  it('shows the skull on the plate from live creature state', () => {
    const world = worldWith(base({ skull: 'Red' }));
    const plates = new Map<number, NameplateHandle>();
    const floor = new Container();
    const draw = () => drawCreatures(world, {} as SpriteAtlas, new Map([[7, floor]]), new PicturePages(), plates, () => false, 1, null);
    draw();
    const plate = plates.get(0x40000001)!;
    expect(labels(plate.container)).toContain('skull-icon');

    // 0x90 CreatureSkull with code 0 clears it
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    const out = new OutputPacket();
    out.addU8(0x90); out.addU32(0x40000001); out.addU8(0);
    out.addU8(0x91); out.addU32(0x40000001); out.addU8(3);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    draw();
    expect(labels(plate.container)).not.toContain('skull-icon');
    expect(labels(plate.container)).toContain('shield-icon');
  });
});

describe('item-look creatures (lookType 0 + lookTypeEx)', () => {
  const ITEM = 1234;
  const thing: ThingType = {
    id: ITEM,
    category: ThingCategory.Item,
    attrs: new Map(),
    frameGroup: {
      width: 1, height: 1, exactSize: 32, layers: 1,
      numPatternX: 1, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [9],
    },
  };
  const atlas = {
    datIndex: new Map([[ITEM, thing]]),
    creatureIndex: new Map(),
    atlasTextures: { pages: new Map([[0, Texture.WHITE]]) },
    layout: new Map([[9, { page: 0, x: 0, y: 0 }]]),
  } as unknown as SpriteAtlas;

  const sprites = (floor: Container) =>
    floor.children.filter(c => c.label !== 'attack-target' && c.children.length > 0 && c.children[0].constructor.name === 'Sprite');

  it('renders the item sprite on the creature tile', () => {
    const world = worldWith(base({ outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0, lookTypeEx: ITEM } }));
    const floor = new Container();
    const movables = drawCreatures(world, atlas, new Map([[7, floor]]), new PicturePages(), new Map(), () => false, 1, null);
    expect(movables.some(m => m.isSprite)).toBe(true);
    const sprite = sprites(floor)[0].children[0];
    expect(sprite.x).toBe(101 * 32);
    expect(sprite.y).toBe(100 * 32);
  });

  it('draws nothing for an invisible creature or an unknown item', () => {
    for (const lookTypeEx of [undefined, 999]) {
      const world = worldWith(base({ outfit: { lookType: 0, head: 0, body: 0, legs: 0, feet: 0, lookTypeEx } }));
      const floor = new Container();
      const movables = drawCreatures(world, atlas, new Map([[7, floor]]), new PicturePages(), new Map(), () => false, 1, null);
      expect(movables.some(m => m.isSprite)).toBe(false);
    }
  });

  it('parses lookTypeEx from the outfit packet', () => {
    const out = new OutputPacket();
    out.addU32(5); out.addU8(0); out.addU16(ITEM);
    expect(parseCreatureOutfit(new InputPacket(out.toArrayBuffer()))).toMatchObject({ lookType: 0, lookTypeEx: ITEM });

  });
});
