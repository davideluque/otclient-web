import { bindVisualViewport, readVisualViewport } from './chat/viewportChat';
import { VIEWPORT_EVENT } from './jamera/viewport';
import { hasChatStrip } from './ui/chatStrip';
import { readPlayArea } from './safeArea';

/** Make a fixed panel movable by dragging a dedicated header/handle. */
export function makeDraggable(panel: HTMLElement, handle: HTMLElement): () => void {
  handle.style.cursor = 'grab';
  handle.style.touchAction = 'none';

  let activePointer: number | null = null;
  let offsetX = 0;
  let offsetY = 0;
  let panelWidth = 0;
  let panelHeight = 0;

  let stopViewport: (() => void) | undefined;
  let sizes: ResizeObserver | undefined;

  const moveTo = (x: number, y: number): void => {
    const viewport = readVisualViewport();
    const bottom = hasChatStrip() && parseFloat(document.documentElement.style.getPropertyValue('--world-bottom'));
    const area = readPlayArea(viewport.width, bottom || viewport.height);
    const left = viewport.offsetLeft + area.x;
    // On a big screen the status area stays free too (#775).
    const status = document.documentElement.classList.contains('tv-layout') ? document.querySelector('.hud')?.getBoundingClientRect().bottom ?? 0 : 0;
    const top = Math.max(viewport.offsetTop + area.y, status);
    const maxLeft = left + Math.max(0, area.width - panelWidth);
    const maxTop = Math.max(top, viewport.offsetTop + area.y + area.height - panelHeight);
    panel.style.left = `${Math.min(maxLeft, Math.max(left, x))}px`;
    panel.style.top = `${Math.min(maxTop, Math.max(top, y))}px`;
  };

  const keepInView = (): void => {
    const rect = panel.getBoundingClientRect();
    // A hidden panel reports zero. Its last visible size still keeps its
    // saved position reachable when reopened after a rotation.
    if (rect.width) panelWidth = rect.width;
    if (rect.height) panelHeight = rect.height;
    moveTo(parseFloat(panel.style.left), parseFloat(panel.style.top));
  };

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== activePointer) return;
    event.preventDefault();
    moveTo(event.clientX - offsetX, event.clientY - offsetY);
  };

  const finish = (event: PointerEvent): void => {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    handle.style.cursor = 'grab';
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };

  const onDown = (event: PointerEvent): void => {
    if (activePointer !== null) return;
    if (!event.isPrimary || event.button !== 0) return;
    if (!(event.target instanceof Element)
      || event.target.closest('button, input, select, textarea, a')) return;
    const rect = panel.getBoundingClientRect();
    activePointer = event.pointerId;
    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;
    panelWidth = rect.width;
    panelHeight = rect.height;
    // Convert centered/right-anchored panels to an explicit viewport point.
    panel.style.position = 'fixed';
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.transform = 'none';
    panel.style.margin = '0';
    stopViewport ??= bindVisualViewport(keepInView);
    window.addEventListener(VIEWPORT_EVENT, keepInView);
    // Another layout can make the panel larger where it stands.
    if (!sizes && typeof ResizeObserver === 'function') {
      sizes = new ResizeObserver(keepInView);
      sizes.observe(panel);
    }
    handle.style.cursor = 'grabbing';
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  handle.addEventListener('pointerdown', onDown);
  return () => {
    activePointer = null;
    stopViewport?.();
    window.removeEventListener(VIEWPORT_EVENT, keepInView);
    sizes?.disconnect();
    handle.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };
}
