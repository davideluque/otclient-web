import type { Application } from 'pixi.js';

/** Keys for the game that stays in view without a connection. The login page above it keeps its own, and the browser too. */
export function holdKeys(): () => void {
  const stop = (event: KeyboardEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.jamera-login') || event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopImmediatePropagation();
    // A message that is being written can go on; it is sent later. A button that has the focus is not pressed.
    if (event.key === 'Enter' || event.key === 'Tab' || event.key === ' ' && !target?.matches('input,textarea')) event.preventDefault();
  };
  window.addEventListener('keydown', stop, true);
  return () => { window.removeEventListener('keydown', stop, true); };
}

/** The world as it was last drawn, over the empty canvas until the new session has its first picture. */
export function lastPicture(app: Application): HTMLCanvasElement {
  const { canvas } = app, copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.className = 'last-picture';
  copy.style.cssText = canvas.style.cssText;
  app.render(); // WebGL keeps its picture only until the end of the task that drew it.
  copy.getContext('2d')?.drawImage(canvas, 0, 0);
  canvas.after(copy);
  return copy;
}
