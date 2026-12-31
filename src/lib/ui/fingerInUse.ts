import { loadPlayStyle, onPlayStyle } from '../playStyle';
import { LAYOUT_EVENT } from '../screenLayout';

/** On a computer with a touchscreen, follow pointer events only. A tap also sends mouse events. */
export function fingerInUse(changed?: () => void): () => void {
  const root = document.documentElement;
  let finger = false;
  function show() {
    const computer = root.classList.contains('computer'), style = loadPlayStyle();
    if (!computer) finger = false;
    const on = computer && (style === 'phone' || style === 'automatic' && finger);
    if (root.classList.contains('touch-input') === on) return;
    root.classList.toggle('touch-input', on);
    changed?.();
  }
  function pointer(event: PointerEvent) {
    if (!root.classList.contains('computer')) return;
    if (event.pointerType === 'mouse') {
      if (!finger) return;
      finger = false;
    } else if (event.type === 'pointerdown' && (event.pointerType === 'touch' || event.pointerType === 'pen')) finger = true;
    else return;
    show();
  }
  function key(event: KeyboardEvent) {
    if (!finger || event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input,textarea,select'))) return;
    finger = false;
    show();
  }
  const stop = onPlayStyle(show);
  window.addEventListener(LAYOUT_EVENT, show);
  window.addEventListener('pointerdown', pointer, true);
  window.addEventListener('pointermove', pointer, true);
  window.addEventListener('keydown', key, true);
  show();
  return () => {
    stop();
    window.removeEventListener(LAYOUT_EVENT, show);
    window.removeEventListener('pointerdown', pointer, true);
    window.removeEventListener('pointermove', pointer, true);
    window.removeEventListener('keydown', key, true);
    root.classList.remove('touch-input');
  };
}
