// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFigurePainter, type PaintLook } from '../lib/outfitFigure';
import type { PlayerOutfit } from '../lib/net/common/types';
import { Direction } from '../lib/player';

/** A canvas that remembers which pixels are set: the test page draws nothing. */
const pixels = new WeakMap<HTMLCanvasElement, Set<string>>();
const setOf = (canvas: HTMLCanvasElement) => pixels.get(canvas) ?? pixels.set(canvas, new Set()).get(canvas)!;
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (const at of setOf(this)) { const [x, y] = at.split(',').map(Number); data[(y * width + x) * 4 + 3] = 255; }
        return { data };
      },
      drawImage: (from: HTMLCanvasElement, dx: number, dy: number) => {
        const to = setOf(this);
        to.clear();
        for (const at of setOf(from)) { const [x, y] = at.split(',').map(Number); to.add((x + dx) + ',' + (y + dy)); }
      },
    } as never;
  });
});
afterEach(() => vi.restoreAllMocks());

const look = (lookType: number): PlayerOutfit => ({ lookType, head: 0, body: 0, legs: 0, feet: 0 });
/** One pixel per direction (north, east, south, west), in a picture of 64 x 64. */
const figures: Record<number, [number, number][]> = { 1: [[40, 30], [50, 35], [42, 60], [38, 33]], 2: [[5, 5], [6, 5], [5, 6], [6, 6]] };
const draw = (canvas: HTMLCanvasElement, { lookType }: PlayerOutfit, direction: Direction) => {
  canvas.width = canvas.height = 64;
  setOf(canvas).clear();
  setOf(canvas).add(figures[lookType][direction].join());
};

it('cuts one box around all four directions, so turning does not move the figure (#893)', () => {
  const paint = createFigurePainter((canvas, of, direction, painted) => { draw(canvas, of, direction); painted(); return true; });
  const canvas = document.createElement('canvas');
  const seen = [Direction.North, Direction.East, Direction.South, Direction.West].map(direction => {
    expect(paint(canvas, look(1), direction)).toBe(true);
    return [canvas.width, canvas.height, ...setOf(canvas)];
  });
  expect(seen).toEqual([[13, 31, '2,0'], [13, 31, '12,5'], [13, 31, '4,30'], [13, 31, '0,3']]);
});

it('reuses the pending picture and measures each direction once across returns', () => {
  const pending = new Map<HTMLCanvasElement, () => void>();
  const request = vi.fn<PaintLook>((canvas, of, direction, painted) => {
    pending.set(canvas, () => { draw(canvas, of, direction); painted(); });
    return true;
  });
  const paint = createFigurePainter(request);
  const canvas = document.createElement('canvas');
  for (let i = 0; i < 10; i++) paint(canvas, look(1), Direction.North);
  paint(canvas, look(1), Direction.South);
  expect(pending.size).toBe(5);
  expect(request).toHaveBeenCalledTimes(11 + 4);
  for (const arrive of pending.values()) arrive();
  expect([canvas.width, canvas.height, ...setOf(canvas)]).toEqual([13, 31, '4,30']);
});

it('shows only the look asked for last when pictures arrive late', () => {
  const late: (() => void)[] = [];
  const slow: PaintLook = (canvas, of, direction, painted) => { late.push(() => { draw(canvas, of, direction); painted(); }); return true; };
  const paint = createFigurePainter(slow);
  const canvas = document.createElement('canvas');
  paint(canvas, look(1), 2);
  paint(canvas, look(2), 0);
  late.splice(0, 5).forEach(arrive => arrive());
  expect(setOf(canvas).size).toBe(0);
  late.splice(0).forEach(arrive => arrive());
  expect([canvas.width, canvas.height, ...setOf(canvas)]).toEqual([2, 2, '0,0']);
});

it('does not wait for the other directions to show the one asked for', () => {
  const late: (() => void)[] = [];
  const paint = createFigurePainter((canvas, of, direction, painted) => { late.push(() => { draw(canvas, of, direction); painted(); }); return true; });
  const canvas = document.createElement('canvas');
  paint(canvas, look(1), Direction.South);
  late.shift()!();
  expect([canvas.width, canvas.height, ...setOf(canvas)]).toEqual([1, 1, '0,0']);
  late.splice(0).forEach(arrive => arrive());
  expect([canvas.width, canvas.height, ...setOf(canvas)]).toEqual([13, 31, '4,30']);
});

it('says when a look has no picture', () => {
  expect(createFigurePainter(() => false)(document.createElement('canvas'), look(1), 2)).toBe(false);
});
