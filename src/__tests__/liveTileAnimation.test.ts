// @vitest-environment happy-dom
import {afterEach, expect, it, vi} from 'vitest';
import {Sprite, Texture} from 'pixi.js';
import {createLiveTileAnimation} from '../lib/render/liveTileAnimation';

afterEach(() => vi.useRealTimers());

it('swaps only registered textures and disarms on eviction or teardown', () => {
  vi.useFakeTimers();
  const clock = createLiveTileAnimation();
  const sprite = new Sprite(Texture.WHITE);
  const item = {sprite, texturesByPhase:[Texture.WHITE, Texture.EMPTY]};
  clock.sync();
  expect(vi.getTimerCount()).toBe(0);
  clock.sprites.add(item);
  clock.sync();
  clock.sync();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(500);
  expect(sprite.texture).toBe(Texture.EMPTY);
  expect(clock.frame()).toBe(1);
  clock.sprites.delete(item);
  clock.sync();
  vi.advanceTimersByTime(500);
  expect(sprite.texture).toBe(Texture.EMPTY);
  expect(vi.getTimerCount()).toBe(0);
  clock.sprites.add(item);
  clock.sync();
  clock.destroy();
  expect(vi.getTimerCount()).toBe(0);
  expect(clock.sprites.size).toBe(0);
  sprite.destroy();
});
