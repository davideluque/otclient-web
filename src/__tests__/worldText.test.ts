// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import type { Text } from 'pixi.js';

let world: typeof import('../lib/render/worldText'), plates: typeof import('../lib/render/nameplate');
beforeEach(async () => {
  vi.resetModules();
  world = await import('../lib/render/worldText');
  plates = await import('../lib/render/nameplate');
});
const nameOf = () => plates.createNameplate('Rat', 100).container.children[0] as Text;
/** Height of the letters on the screen, in pixels of the page. */
const onScreen = (text: Text, zoom: number) => Number(text.style.fontSize) * text.scale.y * zoom;

it('gives names the size of the text of the bars, at any zoom, and follows the chosen size', () => {
  const name = nameOf();
  // 1920 by 1080, then 1280 by 720: the units of Medium, Small and Large (gamePanel.css).
  for (const [zoom, units] of [[4, [1.352, 1.217, 1.69]], [2.667, [0.901, 0.811, 1.127]]] as const) {
    world.setWorldTextZoom(zoom);
    for (const unit of units) {
      world.setWorldTextUnit(unit);
      expect(onScreen(name, zoom)).toBeCloseTo(18 * unit, 5);
    }
  }
});

it('orders names, speech and damage by size, all well below the size before', () => {
  world.setWorldTextZoom(4);
  world.setWorldTextUnit(1.352);
  const { name, speech, damage } = world.WORLD_TEXT;
  const sizes = [name, speech, damage].map(fontSize => onScreen(world.createWorldText({ text: 'x', style: { fontSize } }), 4));
  expect(sizes.map(Math.round)).toEqual([24, 27, 32]); // They were 36, 44 and 48.
});

it('stays readable on a small phone and never outgrows its creature', () => {
  const name = nameOf();
  world.setWorldTextUnit(0.72);
  world.setWorldTextZoom(412 / 352);
  expect(onScreen(name, 412 / 352)).toBeCloseTo(11, 5);
  world.setWorldTextZoom(915 / 480);
  expect(onScreen(name, 915 / 480)).toBeCloseTo(12.96, 5);
  world.setWorldTextUnit(5);
  expect(Number(name.style.fontSize) * name.scale.y).toBeCloseTo(9, 5);
});

it('draws text pixel for pixel, on a very fine display in blocks of whole pixels', () => {
  const name = nameOf(), speech = world.createWorldText({ text: 'exura', style: { fontSize: 20 } });
  // [pixels of the display per pixel of the page, its pixels per dot of a name]
  for (const [ratio, dot] of [[1, 1], [2, 2]]) {
    world.setWorldTextZoom(4, ratio);
    world.setWorldTextUnit(1.352);
    expect(speech.scale.x * 4 * ratio / speech.resolution).toBeCloseTo(1, 5);
    expect(name.scale.x * 4 * ratio / name.resolution).toBeCloseTo(dot, 5);
  }
  // Without smoothing between the dots, or they would blur.
  expect(name.textureStyle?.scaleMode).toBe('nearest');
});

it('ignores a size that is not ready and limits the texture', () => {
  const text = world.createWorldText({ text: '10' });
  world.setWorldTextZoom(4);
  world.setWorldTextUnit(1.5);
  for (const wrong of [0, Number.NaN, -1]) { world.setWorldTextZoom(wrong); world.setWorldTextUnit(wrong); }
  expect(text.resolution).toBe(1.5);
  world.setWorldTextZoom(4, 40);
  expect(text.resolution).toBe(8);
});
