/**
 * Safari on an iPhone zooms the page with a double tap or two fingers, also where `touch-action` and the
 * viewport forbid it, and quick taps on the joystick are double taps. Only stopping its own answer to the
 * touch helps. That also takes the click away, so a button gets it from here. Other browsers keep to the rules.
 */
const DOUBLE_TAP_MS = 500;
/** Two taps further apart than this are two buttons. */
const NEAR_PX = 60;
/** A finger that stayed longer or moved further did not tap. */
const TAP_MS = 500, TAP_PX = 10;
const TYPED = 'input,textarea,select,[contenteditable]';

export function stopSafariZoom(doc: Document = document): () => void {
  if (!('ongesturestart' in window)) return () => {};
  const down = new Map<number, { x: number; y: number; at: number }>();
  let last = { x: 0, y: 0, at: -Infinity };

  const onStart = (e: TouchEvent): void => {
    for (const t of e.changedTouches) down.set(t.identifier, { x: t.clientX, y: t.clientY, at: e.timeStamp });
  };
  const onMove = (e: TouchEvent): void => {
    for (const t of e.changedTouches) {
      const start = down.get(t.identifier);
      if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) >= TAP_PX) down.delete(t.identifier); // Also when it comes back.
    }
  };
  const onCancel = (e: TouchEvent): void => { for (const t of e.changedTouches) down.delete(t.identifier); };
  const onEnd = (e: TouchEvent): void => {
    const target = e.target as Element, stick = !!target.closest('.joystick');
    for (const t of e.changedTouches) {
      const start = down.get(t.identifier), { clientX, clientY } = t;
      down.delete(t.identifier);
      const second = e.timeStamp - last.at < DOUBLE_TAP_MS && Math.hypot(clientX - last.x, clientY - last.y) < NEAR_PX;
      last = { x: clientX, y: clientY, at: e.timeStamp };
      if (!stick && !second || target.closest(TYPED) || !e.cancelable || e.defaultPrevented) continue;
      e.preventDefault();
      if (start && e.timeStamp - start.at < TAP_MS && !stick && !target.closest(':disabled')) {
        target.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1, clientX, clientY, pointerType: 'touch' }));
      }
    }
  };
  const stop = (e: Event): void => e.preventDefault();

  doc.addEventListener('touchstart', onStart, { capture: true, passive: true });
  doc.addEventListener('touchmove', onMove, { capture: true, passive: true });
  doc.addEventListener('touchend', onEnd, { passive: false });
  doc.addEventListener('touchcancel', onCancel, true);
  doc.addEventListener('gesturestart', stop);
  doc.addEventListener('gesturechange', stop);
  return () => {
    doc.removeEventListener('touchstart', onStart, true);
    doc.removeEventListener('touchmove', onMove, true);
    doc.removeEventListener('touchend', onEnd);
    doc.removeEventListener('touchcancel', onCancel, true);
    doc.removeEventListener('gesturestart', stop);
    doc.removeEventListener('gesturechange', stop);
  };
}
