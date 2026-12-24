/**
 * Small drawings of the interface as finished pictures.
 *
 * The browser draws an <svg> on its graphics thread, and the first one that
 * appears during play makes that thread prepare for vector shapes: the whole
 * picture stood still for half a second when the first condition icon showed
 * (#768). A small canvas is drawn by the processor in well under a millisecond.
 */
export interface IconShape {
  /** Path data on a 24 x 24 field. */
  d: string;
  /** Line width; filled without it. */
  line?: number;
  evenOdd?: boolean;
}

const FIELD = 24;

function paint(canvas: HTMLCanvasElement, shapes: readonly IconShape[]): void {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
  if (!width || !height || (canvas.width === width && canvas.height === height)) return;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true }); // Keeps it off the graphics thread.
  if (!context) return;
  context.scale(width / FIELD, height / FIELD);
  context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color;
  context.lineCap = context.lineJoin = 'round';
  for (const { d, line, evenOdd } of shapes) {
    const path = new Path2D(d);
    if (line) { context.lineWidth = line; context.stroke(path); } else context.fill(path, evenOdd ? 'evenodd' : 'nonzero');
  }
}

/** A canvas that draws itself in its CSS size and colour, and again when the size changes. */
export function createIcon(shapes: readonly IconShape[], className = ''): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = className;
  canvas.width = canvas.height = 0;
  canvas.setAttribute('aria-hidden', 'true');
  // Runs after layout and before the frame is shown, also when the icon appears.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => paint(canvas, shapes)).observe(canvas);
  return canvas;
}
