// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { createNameplate } from '../lib/render/nameplate';
import { createWorldText, setWorldTextScale } from '../lib/render/worldText';
import type { Text } from 'pixi.js';

it('draws text at its size on screen and follows the zoom', () => {
  setWorldTextScale(3.5);
  const plate = createNameplate('Rat', 100);
  const name = plate.container.children[0] as Text;
  expect(name.text).toBe('Rat');
  expect(name.resolution).toBe(3.5);
  // The name keeps its size in the world; only its texture gets finer.
  expect(name.style.fontSize).toBe(9);
  setWorldTextScale(2.5);
  expect(name.resolution).toBe(2.5);
  plate.destroy();
  setWorldTextScale(3);
  expect(createWorldText({ text: 'exura' }).resolution).toBe(3);
});

it('builds names on a large screen from square blocks of whole screen pixels', () => {
  const plate = createNameplate('Rat', 100);
  const name = plate.container.children[0] as Text;
  // [zoom, screen pixels per dot]: a 1080p TV has 4, a 4K TV 8; a rounding error must not change the look.
  for (const [zoom, dot] of [[4, 2], [3.9999999, 2], [5.5, 2], [8, 4]]) {
    setWorldTextScale(zoom);
    expect(zoom / name.resolution).toBeCloseTo(dot, 5);
  }
  // Without smoothing between the dots, or they would blur.
  expect(name.textureStyle?.scaleMode).toBe('nearest');
  expect(createWorldText({ text: 'exura' }).resolution).toBe(8);
  plate.destroy();
});

it('ignores a zoom that is not ready and limits the texture size', () => {
  const text = createWorldText({ text: '10' });
  setWorldTextScale(2);
  setWorldTextScale(0);
  setWorldTextScale(Number.NaN);
  expect(text.resolution).toBe(2);
  setWorldTextScale(40);
  expect(text.resolution).toBe(8);
});
