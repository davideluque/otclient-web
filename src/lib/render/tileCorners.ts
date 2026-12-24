import { Graphics } from 'pixi.js';
import { TILE_SIZE } from '../../constants';

/**
 * Four corner brackets around a tile: they show which tile is meant and leave
 * what stands on it free. The dark edge keeps them visible on snow and sand.
 */
export function tileCorners(color: number, { x = 0, y = 0, inset = 1.5, width = 1, alpha = 0.8 } = {}): Graphics {
  const marks = new Graphics();
  const far = TILE_SIZE - inset, arm = 6;
  for (const line of [{ width: width + 1.5, color: 0x000000, alpha: 0.35 }, { width, color, alpha }]) {
    for (const [cx, dx] of [[inset, arm], [far, -arm]]) for (const [cy, dy] of [[inset, arm], [far, -arm]]) {
      marks.moveTo(x + cx + dx, y + cy).lineTo(x + cx, y + cy).lineTo(x + cx, y + cy + dy);
    }
    marks.stroke(line);
  }
  return marks;
}
