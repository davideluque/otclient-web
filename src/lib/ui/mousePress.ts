/** What a press of the mouse on a thing means, as in Tibia. A plain left click is not among them: that stays a click. */
export type MousePress = 'use' | 'look' | 'menu';
const MOVE_PX = 5;

/**
 * Right uses, Shift with either button or both buttons look, Ctrl or Cmd with either button asks for the menu.
 * It counts when the buttons are let go, so that both together are never a use first. A finger, a pen and keys go by.
 */
export function onMousePress(el: HTMLElement, run: (press: MousePress) => void): { clicked(event: MouseEvent): boolean } {
  let mouse = false, from: { x: number; y: number } | null = null, both = false, taken = false;
  el.addEventListener('pointerdown', event => {
    taken = false;
    mouse = event.pointerType === 'mouse';
    from = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY } : null;
    both = false;
  });
  // Only the first button of a mouse is a pointerdown; every one is a mousedown.
  el.addEventListener('mousedown', event => { if (from && (event.buttons & 3) === 3) both = true; });
  el.addEventListener('mouseup', event => {
    if (!from || event.button !== 0 && event.button !== 2) return;
    const { x, y } = from, { shiftKey, ctrlKey, metaKey, clientX, clientY } = event;
    if (both && event.buttons & 3) return; // The other one is still down.
    from = null;
    if (Math.hypot(clientX - x, clientY - y) >= MOVE_PX) return; // Dragged.
    const press = both || shiftKey ? 'look' : ctrlKey || metaKey ? 'menu' : event.button === 2 ? 'use' : null;
    if (!press) return;
    taken = event.button === 0 || both;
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
