import { Graphics } from 'pixi.js';
import { TILE_SIZE } from '../../constants';

/**
 * Four corner brackets around a tile: they show which tile is meant and leave
 * what stands on it free. The dark edge keeps them visible on snow and sand.
 */
export function tileCorners(color: number): Graphics {
  const marks = new Graphics();
  const inset = 1.5, far = TILE_SIZE - inset, arm = 6;
  for (const line of [{ width: 2.5, color: 0x000000, alpha: 0.35 }, { width: 1, color, alpha: 0.8 }]) {
    for (const [cx, dx] of [[inset, arm], [far, -arm]]) for (const [cy, dy] of [[inset, arm], [far, -arm]]) {
      marks.moveTo(cx + dx, cy).lineTo(cx, cy).lineTo(cx, cy + dy);
    }
    marks.stroke(line);
  }
  return marks;
}
