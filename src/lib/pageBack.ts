// A phone can discard canvas pixels while the page is in the background.
export let pageReturns = 0;
const listeners = new Set<() => void>();
const pictures = new WeakMap<HTMLCanvasElement, () => void>();

export function onPageBack(run: () => void): () => void {
  listeners.add(run);
  return () => listeners.delete(run);
}

// A pane can throw away all its pictures without having to unregister them.
export function redrawOnReturn(canvas: HTMLCanvasElement, draw: () => void): void {
  pictures.set(canvas, draw);
  canvas.addEventListener('contextrestored', draw);
}

export function redrawPicture(canvas: HTMLCanvasElement): void {
  pictures.get(canvas)?.();
}

function back(): void {
  pageReturns++;
  for (const canvas of document.querySelectorAll('canvas')) redrawPicture(canvas);
  for (const run of listeners) run();
}

if (typeof document !== 'undefined') {
  let state = document.hidden ? 'hidden' : 'initial';
  const hide = () => { state = 'hidden'; };
  function restore(): void {
    if (document.hidden) return hide();
    state = 'restored';
    back();
  }
  window.addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hide();
    else if (state === 'hidden') restore();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && (document.hidden || state !== 'restored')) restore();
  });
  document.addEventListener('webOSRelaunch', restore);
}
