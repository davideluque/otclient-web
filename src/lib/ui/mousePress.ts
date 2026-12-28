import { withKey } from './holdPress';
import type { MousePress } from './mouseRules';

const MOVE_PX = 5;

/**
 * Tells which press of the mouse it was; what it does is in mouseRules.ts. A plain left click is not among them: that stays a click.
 * It counts when the buttons are let go, so that both together are never the right one first.
 * A finger, a pen and keys go by.
 * `what`: what lies there; when that changes before the button is let go, nothing happens. `slack`: how far the mouse may move.
 */
export function onMousePress(
  el: HTMLElement, run: (press: Exclude<MousePress, 'left'>, event: MouseEvent) => void, what: () => unknown = () => null, slack = MOVE_PX,
): { clicked(event: MouseEvent): boolean; destroy(): void } {
  let mouse = false, from: { x: number; y: number; thing: unknown } | null = null, both = false, taken = false;
  /** Dragged away, also when it comes back. */
  const dragged = (event: PointerEvent): void => {
    if (from && event.pointerType !== 'mouse') return; // A finger on a laptop's screen.
    if (from && event.buttons && Math.hypot(event.clientX - from.x, event.clientY - from.y) < slack) return;
    from = null;
    window.removeEventListener('pointermove', dragged, true);
  };
  const pointerdown = (event: PointerEvent): void => {
    mouse = event.pointerType === 'mouse';
    taken = mouse && withKey(event); // Dragged away or without the key at the end, it is still no plain click.
    from = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY, thing: what() } : null;
    both = false;
    if (from) window.addEventListener('pointermove', dragged, true);
  };
  // Only the first button of a mouse is a pointerdown; every one is a mousedown.
  const mousedown = (event: MouseEvent): void => { if (from && (event.buttons & 3) === 3) both = taken = true; };
  const mouseup = (event: MouseEvent): void => {
    if (!from || event.button !== 0 && event.button !== 2) return;
    const { x, y, thing } = from, { shiftKey, ctrlKey, metaKey, altKey, clientX, clientY } = event;
    if (both && event.buttons & 3) return; // The other one is still down.
    from = null;
    window.removeEventListener('pointermove', dragged, true);
    if (Math.hypot(clientX - x, clientY - y) >= slack || what() !== thing) return;
    const press = both || shiftKey ? 'shift' : ctrlKey || metaKey ? 'ctrl' : altKey ? 'alt' : event.button === 2 ? 'right' : null;
    if (!press) return;
    taken ||= event.button === 0;
    run(press, event);
  };
  // The left button also makes a click, which has had its answer, or shall have none.
  const click = (event: MouseEvent): void => {
    if (!event.detail || !taken && !(mouse && withKey(event))) return;
    taken = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  el.addEventListener('pointerdown', pointerdown);
  el.addEventListener('mousedown', mousedown);
  el.addEventListener('mouseup', mouseup);
  el.addEventListener('click', click, true);
  return {
    /** Whether the mouse made this click, not a finger or a key. */
    clicked: event => mouse && event.detail > 0,
    destroy: () => {
      el.removeEventListener('pointerdown', pointerdown);
      el.removeEventListener('mousedown', mousedown);
      el.removeEventListener('mouseup', mouseup);
      el.removeEventListener('click', click, true);
      window.removeEventListener('pointermove', dragged, true);
    },
  };
}
