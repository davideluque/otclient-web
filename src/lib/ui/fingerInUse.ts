import { loadPlayStyle, onPlayStyle } from '../playStyle';
import { LAYOUT_EVENT } from '../screenLayout';

/** On a computer with a touchscreen, follow pointer events only. A tap also sends mouse events. */
export function fingerInUse(changed?: () => void): () => void {
  const root = document.documentElement;
  let finger = false, hearing = false;
  function show() {
    const computer = root.classList.contains('computer'), style = loadPlayStyle();
    if (!computer) finger = false;
    if (hearing !== computer) hear(hearing = computer);
    const on = computer && (style === 'phone' || style === 'automatic' && finger);
    if (root.classList.contains('touch-input') === on) return;
    root.classList.toggle('touch-input', on);
    changed?.();
  }
  function pointer(event: PointerEvent) {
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
  /** Only on a computer: a phone has nothing to switch, and there every moving finger would pass through here. */
  function hear(on: boolean) {
    const change = on ? window.addEventListener : window.removeEventListener;
    change('pointerdown', pointer as EventListener, true);
    change('pointermove', pointer as EventListener, true);
    change('keydown', key as EventListener, true);
  }
  const stop = onPlayStyle(show);
  window.addEventListener(LAYOUT_EVENT, show);
  show();
  return () => {
    stop();
    window.removeEventListener(LAYOUT_EVENT, show);
    hear(false);
    root.classList.remove('touch-input');
  };
}
