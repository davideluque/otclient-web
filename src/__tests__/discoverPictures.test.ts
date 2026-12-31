// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { picture } from '../lib/discover/pictures';

it('draws every Discover picture inside its native square', () => {
  const sizes: Record<Parameters<typeof picture>[0], number> = {
    book: 24, letter: 24, sign: 24, place: 24, locked: 24, person: 24, quest: 24, something: 24,
    deadly: 16, clock: 16, level: 16, key: 16, tool: 16, first: 16, once: 16, unplayed: 16,
    alone: 16, company: 16, 'maybe-alone': 16, visited: 16,
  };
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  try {
    for (const name of Object.keys(sizes) as (keyof typeof sizes)[]) {
      const size = sizes[name];
      let pixels = 0;
      const brush = {
        fillStyle: '',
        fillRect(x: number, y: number, w: number, h: number) {
          expect(brush.fillStyle, name).toMatch(/^#[0-9a-f]{6}$/i);
          expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= size && y + h <= size, name).toBe(true);
          pixels++;
        },
      };
      context.mockReturnValue(brush as never);
      const canvas = picture(name);
      expect([canvas.width, canvas.height], name).toEqual([size, size]);
      expect(pixels, name).toBeGreaterThan(0);
    }
  } finally { context.mockRestore(); }
});
