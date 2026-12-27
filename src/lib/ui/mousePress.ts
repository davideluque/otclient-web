/** What a press of the mouse on a thing means, as in Tibia. A plain left click is not among them: that stays a click. */
export type MousePress = 'use' | 'look' | 'menu';
const MOVE_PX = 5;

/**
 * Right uses, Shift with either button or both buttons look, Ctrl or Cmd with either button asks for the menu.
 * It counts when the buttons are let go, so that both together are never a use first. A finger, a pen and keys go by.
 * `what`: what lies there; when that changes before the button is let go, nothing happens.
 */
export function onMousePress(el: HTMLElement, run: (press: MousePress) => void, what: () => unknown = () => null): { clicked(event: MouseEvent): boolean } {
  let mouse = false, from: { x: number; y: number; thing: unknown } | null = null, both = false, taken = false;
  /** Dragged away, also when it comes back. */
  const dragged = (event: PointerEvent): void => {
    if (from && event.buttons && Math.hypot(event.clientX - from.x, event.clientY - from.y) < MOVE_PX) return;
    from = null;
    window.removeEventListener('pointermove', dragged, true);
  };
  el.addEventListener('pointerdown', event => {
    taken = false;
    mouse = event.pointerType === 'mouse';
    from = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY, thing: what() } : null;
    both = false;
    if (from) window.addEventListener('pointermove', dragged, true);
  });
  // Only the first button of a mouse is a pointerdown; every one is a mousedown.
  el.addEventListener('mousedown', event => { if (from && (event.buttons & 3) === 3) both = taken = true; });
  el.addEventListener('mouseup', event => {
    if (!from || event.button !== 0 && event.button !== 2) return;
    const { x, y, thing } = from, { shiftKey, ctrlKey, metaKey, clientX, clientY } = event;
    if (both && event.buttons & 3) return; // The other one is still down.
    from = null;
    window.removeEventListener('pointermove', dragged, true);
    if (Math.hypot(clientX - x, clientY - y) >= MOVE_PX || what() !== thing) return;
    const press = both || shiftKey ? 'look' : ctrlKey || metaKey ? 'menu' : event.button === 2 ? 'use' : null;
    if (!press) return;
    taken ||= event.button === 0;
    run(press);
  });
  // The left button also makes a click, which has had its answer.
  el.addEventListener('click', event => {
    if (!taken || !event.detail) return;
    taken = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  /** Whether the mouse made this click, not a finger or a key. */
  return { clicked: event => mouse && event.detail > 0 };
}
