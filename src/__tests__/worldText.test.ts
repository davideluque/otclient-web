// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { createNameplate } from '../lib/render/nameplate';
import { createWorldText, setWorldTextScale } from '../lib/render/worldText';
import type { Text } from 'pixi.js';

it('draws names at their size on screen and follows the zoom', () => {
  setWorldTextScale(4);
  const plate = createNameplate('Rat', 100);
  const name = plate.container.children[0] as Text;
  expect(name.text).toBe('Rat');
  expect(name.resolution).toBe(4);
  // The name keeps its size in the world; only its texture gets finer.
  expect(name.style.fontSize).toBe(9);
  setWorldTextScale(2.5);
  expect(name.resolution).toBe(2.5);
  plate.destroy();
  setWorldTextScale(3);
  expect(createWorldText({ text: 'exura' }).resolution).toBe(3);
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
