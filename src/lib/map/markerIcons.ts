/** The pictures of the map marks (#856), drawn in code on a grid of 24, with a dark edge so they show on every ground. */
import type { MarkerIcon } from './markers';
import { redrawOnReturn } from '../pageBack';

interface Picture { colour: string; path: string; line?: string }
const pictures: Record<MarkerIcon, Picture> = {
  star: { colour: '#ffd75e', path: 'M12 2.5l2.9 6.2 6.7.8-5 4.6 1.4 6.7-6-3.4-6 3.4 1.4-6.7-5-4.6 6.7-.8z' },
  flag: { colour: '#ff6b5e', path: 'M5 2.5h2.4v1.3H20l-3.6 4.4L20 12.6H7.4v9H5z' },
  house: { colour: '#e8a66b', path: 'M12 2.5L22 12h-3v9h-5v-6h-4v6H5v-9H2z' },
  coin: { colour: '#ffc83d', path: 'M12 2.5a9.5 9.5 0 1 0 0 19a9.5 9.5 0 1 0 0-19z', line: 'M12 6.5v11M15 9c-1-1.6-6-1.7-6 .8s6 2 6 4.5s-5 2.300-6 .6' },
  bag: { colour: '#c98f57', path: 'M8 3h8l-2 4c4.500 2 6.500 6 6.500 9.500c0 3.500-3 5-8.500 5s-8.500-1.500-8.500-5C3.500 13 5.500 9 10 7z', line: 'M9 7.300h6' },
  sword: { colour: '#dfe6f5', path: 'M21.500 2.500l-1 5L11 17l2 2-1.700 1.700-2.800-2.800L5 21.500 2.500 19l3.600-3.500-2.800-2.800L5 11l2 2 9.500-9.500z' },
  skull: { colour: '#f3efe2', path: 'M12 2.500c-5.500 0-9 3.600-9 8.300c0 3 1.500 5.200 4 6.400v4.300h10v-4.300c2.500-1.200 4-3.400 4-6.400c0-4.700-3.500-8.300-9-8.300z', line: 'M8 10.500v1.500M16 10.500v1.500M12 14.500v.6M10.500 19v2M13.500 19v2' },
  cross: { colour: '#ff5048', path: 'M5.500 2.500L12 9l6.500-6.500 3 3L15 12l6.500 6.500-3 3L12 15l-6.500 6.500-3-3L9 12 2.500 5.500z' },
  question: { colour: '#7ec4ff', path: 'M6 8.500c0-3.700 2.600-6 6.200-6s6 2.200 6 5.400c0 4.300-4.400 4.500-4.400 7.600h-3.800c0-4.500 4.200-4.900 4.200-7.300c0-1.300-.8-2.100-2.100-2.100c-1.500 0-2.300.9-2.300 2.400zM10 17.500h4v4h-4z' },
  exclamation: { colour: '#ffa53d', path: 'M9.500 2.500h5l-.8 12.500h-3.400zM10 17.500h4v4h-4z' },
};
const paths = new Map<string, Path2D>();
function path(data: string): Path2D {
  let known = paths.get(data);
  if (!known) paths.set(data, known = new Path2D(data));
  return known;
}

/** Draws a mark with its middle at `x`, `y`. */
export function drawMarker(context: CanvasRenderingContext2D, icon: MarkerIcon, x: number, y: number, size: number): void {
  const { colour, path: shape, line } = pictures[icon];
  context.save();
  context.translate(x - size / 2, y - size / 2);
  context.scale(size / 24, size / 24);
  context.lineJoin = context.lineCap = 'round';
  context.strokeStyle = '#0a0c15';
  context.lineWidth = 4;
  context.stroke(path(shape));
  context.fillStyle = colour;
  context.fill(path(shape));
  if (line) { context.lineWidth = 2.2; context.stroke(path(line)); }
  context.restore();
}

/** The same picture for a button. */
export function markerPicture(icon: MarkerIcon): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const draw = (): void => {
    canvas.width = canvas.height = 56;
    const context = canvas.getContext('2d');
    if (context) drawMarker(context, icon, 28, 28, 46);
  };
  redrawOnReturn(canvas, draw);
  draw();
  return canvas;
}
