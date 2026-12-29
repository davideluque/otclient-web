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
}

function back(): void {
  pageReturns++;
  for (const canvas of document.querySelectorAll('canvas')) pictures.get(canvas)?.();
  for (const run of listeners) run();
}

if (typeof document !== 'undefined') {
  let hidden = document.hidden, justVisible = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hidden = true; return; }
    if (!hidden) return;
    hidden = false;
    // A history restore can also send pageshow before this frame is displayed.
    justVisible = true;
    requestAnimationFrame(() => { justVisible = false; });
    back();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    if (document.hidden) hidden = true;
    else if (hidden || !justVisible) { hidden = false; back(); }
  });
}
