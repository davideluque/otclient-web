// @vitest-environment happy-dom
import { Container, Graphics, Rectangle, Sprite, Texture, TextureSource } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { EffectSprites } from '../lib/render/effectSprites';

const source = new TextureSource({ width: 64, height: 32 });
const [a, b] = [0, 32].map((x) => new Texture({ source, frame: new Rectangle(x, 0, 32, 32) }));

const shown = (effects: EffectSprites) => effects.container.children.flatMap((layer) => (layer as Container).children)
  .filter((child) => child.visible).map((child) => ({ texture: child instanceof Sprite ? child.texture : 'square', x: child.x, y: child.y }));

describe('EffectSprites', () => {
  it('draws a frame in order, squares above all, and uses the same sprites for the next', () => {
    const effects = new EffectSprites();
    effects.begin();
    effects.square(0xff0000, 5, 6);
    effects.sprite(a, 1, 2);
    effects.sprite(b, 3, 4);
    effects.end();
    expect(shown(effects)).toEqual([{ texture: a, x: 1, y: 2 }, { texture: b, x: 3, y: 4 }, { texture: 'square', x: 5, y: 6 }]);
    const before = effects.container.children.flatMap((layer) => [...(layer as Container).children]);
    effects.begin();
    effects.sprite(b, 7, 8);
    effects.end();
    expect(shown(effects)).toEqual([{ texture: b, x: 7, y: 8 }]);
    effects.begin();
    effects.sprite(a, 1, 1);
    effects.sprite(a, 2, 2);
    effects.square(0xff0000, 0, 0);
    effects.end();
    expect(effects.container.children.flatMap((layer) => (layer as Container).children)).toEqual(before);
    effects.destroy();
  });

  it('never touches the draw list of the world', () => {
    const world = new Container({ isRenderGroup: true }), effects = new EffectSprites();
    world.addChild(effects.container);
    world.renderGroup.structureDidChange = false;
    for (const count of [3, 0, 5]) {
      effects.begin();
      for (let i = 0; i < count; i++) effects.sprite(a, i, 0);
      if (count) effects.square(count, 0, 0);
      effects.end();
    }
    expect(world.renderGroup.structureDidChange).toBe(false);
    world.destroy({ children: true });
  });

  it('holds no picture it does not show', () => {
    const effects = new EffectSprites(), held = () => { const seen: Texture[] = []; effects.visitTextures((t) => seen.push(t)); return seen; };
    effects.begin();
    effects.sprite(a, 0, 0);
    effects.sprite(b, 0, 0);
    effects.end();
    expect(held()).toEqual([a, b]);
    effects.begin();
    effects.sprite(b, 0, 0);
    effects.end();
    expect(held()).toEqual([b]);
    expect(effects.spriteParent.children.some((child) => (child as Sprite).texture === a)).toBe(false);
    effects.destroy();
    expect(a.destroyed).toBe(false);
  });

  it('draws a square again only for another colour', () => {
    const effects = new EffectSprites();
    const frame = (color: number) => { effects.begin(); effects.square(color, 0, 0); effects.end(); return (effects.container.children[1] as Container).children[0] as Graphics; };
    const square = frame(0xff0000), { context } = square, ops = context.instructions.length, first = context.instructions[0];
    frame(0xff0000);
    expect(context.instructions[0]).toBe(first);
    frame(0x00ff00);
    expect(context.instructions[0]).not.toBe(first);
    expect(context.instructions).toHaveLength(ops);
    effects.destroy();
  });
});
