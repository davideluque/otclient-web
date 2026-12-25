// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { BufferImageSource, Texture } from 'pixi.js';
import { PicturePages } from '../lib/render/picturePages';

const MB = 1 << 20;
/** Every pixel tells its picture and its place in it. */
const picture = (id: number, width: number, height = width) => {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set([id, x, y, 255], (y * width + x) * 4);
  return pixels;
};
const pixel = ({ source, frame }: Texture, x: number, y: number) => {
  const at = ((frame.y + y) * source.width + frame.x + x) * 4;
  return Array.from((source.resource as Uint8Array).subarray(at, at + 4));
};

describe('PicturePages', () => {
  it('puts pictures of one size on one page, unchanged and each with its own edge around it', () => {
    const pages = new PicturePages();
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ({ id, texture: pages.add(String(id), picture(id, 64), 64, 64) }));
    expect(new Set(all.map(({ texture }) => texture.source)).size).toBe(1);
    for (const { id, texture } of all) {
      expect([texture.width, texture.height]).toEqual([64, 64]);
      for (const [x, y] of [[0, 0], [63, 0], [31, 17], [0, 63], [63, 63]]) expect(pixel(texture, x, y)).toEqual([id, x, y, 255]);
      // As a texture of its own would answer just outside its edge.
      for (const [x, y] of [[-1, 5], [64, 5], [5, -1], [5, 64], [-1, -1], [64, 64]]) {
        expect(pixel(texture, x, y)).toEqual([id, Math.min(63, Math.max(0, x)), Math.min(63, Math.max(0, y)), 255]);
      }
    }
  });

  it('takes pictures of every size, also one that is too large for a page', () => {
    const pages = new PicturePages();
    for (const [width, height] of [[32, 32], [64, 32], [32, 64], [96, 96], [128, 64], [192, 160]]) {
      const texture = pages.add(`${width}x${height}`, picture(7, width, height), width, height);
      expect([texture.width, texture.height]).toEqual([width, height]);
      expect(pixel(texture, width - 1, height - 1)).toEqual([7, width - 1, height - 1, 255]);
    }
  });

  it('sends only the rows that changed to the GPU', () => {
    const pages = new PicturePages();
    const { source } = pages.add('a', picture(1, 32), 32, 32);
    const update = vi.spyOn(source as BufferImageSource, 'update');
    pages.upload();
    expect(update).toHaveBeenCalledExactlyOnceWith(0, 34 * 512);
    pages.upload();
    expect(update).toHaveBeenCalledOnce();
  });

  it('stays within its memory, keeps what is on screen, and forgets the oldest first', () => {
    const shown = new Set<Texture>(), gone: string[] = [];
    const pages = new PicturePages(3 * MB, () => shown, (key) => gone.push(key));
    shown.add(pages.add('shown', picture(9, 64), 64, 64));
    for (let i = 0; i < 1000; i++) {
      // Big creatures between many small ones.
      const size = i % 3 ? 32 : i % 2 ? 64 : 128;
      pages.add(String(i), picture(1, size), size, size);
      expect(pages.bytes).toBeLessThanOrEqual(3 * MB);
    }
    const [texture] = shown;
    expect(pages.get('shown')).toBe(texture);
    expect(texture.destroyed).toBe(false);
    expect(pixel(texture, 3, 4)).toEqual([9, 3, 4, 255]);
    expect(pages.get('999')).toBeDefined();
    expect(gone[0]).toBe('0');
    expect(gone.every((key) => !pages.get(key))).toBe(true);
  });

  it('takes more memory only while that much is on screen', () => {
    const shown = new Set<Texture>();
    const pages = new PicturePages(MB, () => shown);
    for (let i = 0; i < 60; i++) shown.add(pages.add(String(i), picture(i, 64), 64, 64));
    expect(pages.bytes).toBe(2 * MB);
    expect([...shown].some((texture) => texture.destroyed)).toBe(false);
    shown.clear();
    for (let i = 60; i < 200; i++) pages.add(String(i), picture(1, 64), 64, 64);
    expect(pages.bytes).toBe(MB);
  });

  it('keeps one limit for shared pages and very large pictures', () => {
    const pages = new PicturePages(6 * MB);
    const fill = (name: string, size: number, count: number) => {
      for (let i = 0; i < count; i++) {
        pages.add(name + i, picture(1, size), size, size);
        expect(pages.bytes).toBeLessThanOrEqual(6 * MB);
      }
    };
    fill('small', 64, 400);
    fill('large', 256, 30);
    fill('again', 64, 400);
  });

  it('makes room for another size by emptying one page, not all of them', () => {
    const shown = new Set<Texture>(), gone: string[] = [];
    const pages = new PicturePages(3 * MB, () => shown, (key) => gone.push(key));
    const small = Array.from({ length: 3 * 49 }, (_, i) => pages.add(String(i), picture(i, 64), 64, 64));
    shown.add(small[0]).add(small[100]); // The first and the third page.
    const big = pages.add('big', picture(5, 128), 128, 128);
    expect(big.source).toBe(small[60].source);
    expect(gone).toHaveLength(49);
    expect(pages.get('100')).toBe(small[100]);
    // Nothing left to empty: one more page, and the prepared pictures stay.
    shown.add(big);
    for (let i = 0; i < 9; i++) shown.add(pages.add('b' + i, picture(5, 128), 128, 128));
    expect(gone).toHaveLength(49);
    expect(pages.bytes).toBe(4 * MB);
  });

  it('asks for a new draw list whenever a texture is let go, and looks at the screen only when memory is short', () => {
    const inUse = vi.fn(() => new Set<Texture>()), gone = vi.fn();
    const pages = new PicturePages(MB, inUse, undefined, gone);
    for (let i = 0; i < 4; i++) pages.add('large' + i, picture(1, 256), 256, 256);
    expect([inUse.mock.calls.length, gone.mock.calls.length]).toEqual([0, 0]);
    for (let i = 4; i < 40; i++) pages.add('large' + i, picture(1, 256), 256, 256);
    expect(inUse).toHaveBeenCalled();
    expect(gone.mock.calls.length).toBeGreaterThan(0);
  });
});
