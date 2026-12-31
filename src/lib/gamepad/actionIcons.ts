import { chase, hand, loot, swordAndShield } from '../combatIcons';

/**
 * Pictures for the button actions that are not spells, drawn in code on the
 * spell art's 38 px grid with the same bevel, so they sit beside it as equals.
 */
export type Shape = (x: number, y: number) => number;
const SIZE = 38;
export const MID = 18.5;
export const dot = (cx: number, cy: number, r: number): Shape => (x, y) => Math.hypot(x - cx, y - cy) - r;
export const ring = (cx: number, cy: number, r: number, w: number): Shape => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w;
export const box = (cx: number, cy: number, w: number, h: number): Shape => (x, y) => Math.max(Math.abs(x - cx) - w, Math.abs(y - cy) - h);
export const line = (ax: number, ay: number, bx: number, by: number, w: number): Shape => (x, y) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) - w;
};
export const all = (...shapes: Shape[]): Shape => (x, y) => Math.min(...shapes.map(shape => shape(x, y)));
const crosshair = (cx: number): Shape => all(ring(cx, MID, 8.5, 1.4), dot(cx, MID, 2.2),
  line(cx, MID - 8, cx, MID - 11, 1), line(cx, MID + 8, cx, MID + 11, 1),
  line(cx - 8, MID, cx - 11, MID, 1), line(cx + 8, MID, cx + 11, MID, 1));

export interface Sign { main: Shape; over?: Shape; overLight?: string; overDark?: string }
const signs: Record<string, Sign> = {
  'action:previous': { main: crosshair(22), over: all(line(10, 11.5, 4, MID, 1.7), line(4, MID, 10, 25.5, 1.7)) },
  'action:next': { main: crosshair(15), over: all(line(27, 11.5, 33, MID, 1.7), line(33, MID, 27, 25.5, 1.7)) },
  'action:stop': { main: crosshair(MID), over: all(line(9, 9, 28, 28, 2), line(28, 9, 9, 28, 2)), overLight: '#ff8a7d', overDark: '#d8433f' },
  'action:quick-chat': { main: all(box(MID, 16, 11, 7.5), box(13, 25.5, 2.5, 3)),
    over: all(dot(12.5, 16, 1.5), dot(MID, 16, 1.5), dot(24.5, 16, 1.5)), overLight: '#26345c', overDark: '#26345c' },
  'action:chat': { main: all(box(MID, 16, 11, 7.5), box(13, 25.5, 2.5, 3)),
    over: all(line(11, 13, 26, 13, 1), line(11, 16.5, 26, 16.5, 1), line(11, 20, 20, 20, 1)), overLight: '#26345c', overDark: '#26345c' },
  'action:controls': { main: all(box(MID, 18, 10.5, 5.5), dot(9.5, 22, 4.5), dot(27.5, 22, 4.5)),
    over: all(line(10, 17, 15, 17, 1), line(12.5, 14.5, 12.5, 19.5, 1), dot(24, 15.5, 1.4), dot(26.5, 18.5, 1.4)), overLight: '#26345c', overDark: '#26345c' },
  'action:next-set': { main: all(dot(11, 12, 3), dot(11, 25, 3), dot(19, MID, 3)),
    over: all(line(25, 12, 31, MID, 1.7), line(31, MID, 25, 25, 1.7)) },
  'action:next-preset': { main: all(box(14, 12, 5.5, 2), box(14, MID, 5.5, 2), box(14, 25, 5.5, 2)),
    over: all(line(24, 11.5, 31, MID, 1.7), line(31, MID, 24, 25.5, 1.7)) },
  'action:inventory': { main: all(box(MID, 20.5, 9.5, 8.5), box(MID, 13, 7.5, 3), ring(MID, 9.5, 3.5, 1.2)),
    over: all(box(MID, 23.5, 5.5, 3.5), line(10, 16.5, 27, 16.5, .7)) },
  'action:map': { main: all(box(MID, MID, 11.5, 9)), over: all(line(14.5, 10, 14.5, 27, .7), line(22.5, 10, 22.5, 27, .7), dot(26.5, 15, 1.7)),
    overLight: '#26345c', overDark: '#26345c' },
  'action:minimap-in': { main: all(ring(16, 16, 8.5, 1.6), line(22.5, 22.5, 28.5, 28.5, 2.2)), over: all(line(12, 16, 20, 16, 1.2), line(16, 12, 16, 20, 1.2)) },
  'action:minimap-out': { main: all(ring(16, 16, 8.5, 1.6), line(22.5, 22.5, 28.5, 28.5, 2.2)), over: line(12, 16, 20, 16, 1.2) },
  'action:use': { main: all(ring(12, 12, 5, 2), line(16, 16, 29, 29, 2), line(23, 23, 19, 27, 2), line(28, 28, 24, 32, 2)) },
  'action:attack': { main: all(line(9, 9, 15, 9, 1.4), line(9, 9, 9, 15, 1.4), line(28, 9, 22, 9, 1.4), line(28, 9, 28, 15, 1.4),
    line(9, 28, 15, 28, 1.4), line(9, 28, 9, 22, 1.4), line(28, 28, 22, 28, 1.4), line(28, 28, 28, 22, 1.4)), over: dot(MID, MID, 4) },
  'action:battle': { main: all(line(15, 11, 29, 11, 1.7), line(15, 26, 29, 26, 1.7)),
    over: all(box(MID, MID, 12, 3.2), dot(9, 11, 2), dot(9, 26, 2)), overLight: '#ff8a7d', overDark: '#d8433f' },
  'action:tile-options': { main: all(line(15, 11, 29, 11, 1.7), line(15, MID, 29, MID, 1.7), line(15, 26, 29, 26, 1.7)),
    over: all(dot(9, 11, 2), dot(9, MID, 2), dot(9, 26, 2)) },
};

/** The colour of the ground, and what the light at its middle adds. */
export interface Tint { base: readonly [number, number, number]; glow: readonly [number, number, number] }
const blue: Tint = { base: [28, 36, 62], glow: [30, 42, 62] };

export function paint({ main, over, overLight = '#b9dcff', overDark = '#6cb2ff' }: Sign, { base, glow: light } = blue): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d', { willReadFrequently: true }); // Read back at once: never through the graphics chip.
  if (!g) return '';
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const edge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
    const grain = ((x * 73 + y * 151 + x * y * 31) % 17) / 17, glow = 1 - Math.hypot(x - MID, y - 14) / 34;
    let color = `rgb(${base.map((part, i) => Math.round(part + grain * (9 + i) + glow * light[i])).join()})`;
    if (edge < 3) color = edge === 0 ? '#0b0d16' : edge === 2 ? '#1a2038' : x + y < SIZE ? '#a9bbe0' : '#3d4a70';
    else {
      // At 78% the round crop of the button never cuts the sign.
      const sx = MID + (x - MID) / .78, sy = MID + (y - MID) / .78;
      const m = main(sx, sy), o = over ? over(sx, sy) : Infinity;
      if (m < 1.3) color = '#0a0c15';
      if (m < 0) color = y < 15 ? '#ffffff' : y < 23 ? '#d6def0' : '#9aa8c8';
      if (o < 1.5) color = '#0a0c15';
      if (o < 0) color = y < 18 ? overLight : overDark;
    }
    g.fillStyle = color;
    g.fillRect(x, y, 1, 1);
  }
  return canvas.toDataURL();
}

/** Leave room for the round cut of the hotkey. */
const picture = (svg: string) => 'data:image/svg+xml,' + encodeURIComponent(svg.replace('0 0 32 32', '-5 -5 42 42').replace(/currentColor/g, 'white'));
const drawn = new Map<string, string>([['action:chase', picture(chase)], ['action:secure', picture(hand)], ['action:fighting-style', picture(swordAndShield)], ['action:loot-nearby', picture(loot)]]);
/** Picture URL of a named action, or '' when it has none. */
export function actionIconUrl(id: string): string {
  let url = drawn.get(id);
  if (url === undefined) drawn.set(id, url = signs[id] ? paint(signs[id]) : '');
  return url;
}
