import type { CreatureMarkers } from '../net/common/types';

export const SKULL_BITMAP = [
  '..ooooooo..',
  '.oXXXXXXXo.',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXeeXXXeeXo',
  'oXeeXXXeeXo',
  'oXXXXeXXXXo',
  '.oXXXXXXXo.',
  '..oXeXeXo..',
  '..oXXXXXo..',
  '...ooooo...',
];
export const SKULL_COLORS: Record<NonNullable<CreatureMarkers['skull']>, number> = {
  Yellow: 0xffe600,
  Green: 0x20d020,
  White: 0xffffff,
  Red: 0xff2020,
  Black: 0x686868,
};

export const skullEdge = (color: number) => color === SKULL_COLORS.Black ? 0xd01010 : 0x000000;

export function skullPicture(skull: NonNullable<CreatureMarkers['skull']>): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SKULL_BITMAP.length;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const color = SKULL_COLORS[skull];
  SKULL_BITMAP.forEach((row, y) => [...row].forEach((cell, x) => {
    if (cell === '.') return;
    const pixel = cell === 'X' ? color : cell === 'o' ? skullEdge(color) : 0;
    ctx.fillStyle = '#' + pixel.toString(16).padStart(6, '0');
    ctx.fillRect(x, y, 1, 1);
  }));
  return canvas;
}
