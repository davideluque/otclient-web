import type { PlayerOutfit } from './net/common/types';
import { Direction } from './player';

/** Draws a look. False when it has no picture; else `painted` runs once it is on the canvas. */
export type PaintLook = (canvas: HTMLCanvasElement, look: PlayerOutfit, direction: Direction, painted: () => void) => boolean;
export interface Box { left: number; top: number; right: number; bottom: number }

const DIRECTIONS = [Direction.North, Direction.East, Direction.South, Direction.West];
// The sheet store replaces a waiting draw by its canvas, even when we crop it afterwards.
const originals = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

/** A canvas to read back from. One on the graphics chip would stop the game until everything before is drawn. */
export function readableCanvas(destination?: HTMLCanvasElement): HTMLCanvasElement {
  const previous = destination && originals.get(destination);
  if (previous) return previous;
  const canvas = document.createElement('canvas');
  canvas.getContext('2d', { willReadFrequently: true });
  if (destination) originals.set(destination, canvas);
  return canvas;
}

/** The part of the picture where something is drawn, or null. */
export function figureBox(canvas: HTMLCanvasElement): Box | null {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  if (!context || !width || !height) return null;
  const { data } = context.getImageData(0, 0, width, height);
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[(y * width + x) * 4 + 3]) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1);
    top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  return right ? { left, top, right, bottom } : null;
}

/** Puts that part of `from` on `to`, which takes its size. */
export function cut(from: HTMLCanvasElement, { left, top, right, bottom }: Box, to: HTMLCanvasElement): void {
  to.width = right - left;
  to.height = bottom - top;
  to.getContext('2d')?.drawImage(from, -left, -top);
}

/**
 * Draws looks without the empty space around the figure (#893). Where the
 * figure stands in its picture depends on the outfit. One box holds all four
 * directions, so the figure does not jump when it turns.
 */
export function createFigurePainter(paintLook: PaintLook) {
  const boxes = new Map<string, Box>();
  const sides = DIRECTIONS.map(() => readableCanvas());
  let measuring = '';
  /** Shows the look asked for last, as soon as its picture and its box are there. */
  let show = (): void => {};

  function measure(key: string, look: PlayerOutfit): void {
    measuring = key;
    const found: Box[] = [];
    let missing = DIRECTIONS.length;
    const done = (box: Box | null): void => {
      if (box) found.push(box);
      if (--missing) return;
      measuring = '';
      if (!found.length) return;
      boxes.set(key, {
        left: Math.min(...found.map(b => b.left)), top: Math.min(...found.map(b => b.top)),
        right: Math.max(...found.map(b => b.right)), bottom: Math.max(...found.map(b => b.bottom)),
      });
      show();
    };
    for (const direction of DIRECTIONS) {
      const canvas = sides[direction];
      if (!paintLook(canvas, look, direction, () => done(figureBox(canvas)))) done(null);
    }
  }

  return (canvas: HTMLCanvasElement, look: PlayerOutfit, direction: Direction): boolean => {
    const key = look.lookType + ':' + (look.addons ?? 0) + ':' + (look.mount ?? 0);
    const whole = readableCanvas(canvas);
    let painted = false;
    const mine = (): void => {
      if (!painted) return;
      // The other directions can still be loading: until then the box of this one does.
      const box = boxes.get(key) ?? figureBox(whole);
      if (box) cut(whole, box, canvas);
    };
    show = mine;
    if (!paintLook(whole, look, direction, () => { painted = true; if (show === mine) mine(); })) return false;
    if (!boxes.has(key) && measuring !== key) measure(key, look);
    return true;
  };
}
