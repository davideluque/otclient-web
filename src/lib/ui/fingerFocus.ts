/**
 * The yellow of a button says where a keyboard or a controller is. After a finger it would only look as if something
 * were switched on, also on a button that gets the focus back when its window closes. So a finger leaves none behind.
 */
export function noFocusAfterFinger(doc: Document = document): () => void {
  let finger = false;
  const down = (e: PointerEvent): void => { finger = e.pointerType === 'touch'; };
  const key = (): void => { finger = false; };
  const focused = (e: FocusEvent): void => {
    if (!finger || doc.documentElement.classList.contains('pad-input')) return;
    const target = e.target as HTMLElement;
    if (target.matches('button,a,[role=button]')) target.blur();
  };
  doc.addEventListener('pointerdown', down, true);
  doc.addEventListener('keydown', key, true);
  doc.addEventListener('focusin', focused);
  return () => {
    doc.removeEventListener('pointerdown', down, true);
    doc.removeEventListener('keydown', key, true);
    doc.removeEventListener('focusin', focused);
  };
}
