import { showActionSheet, type ActionSheetHandle } from '../actionSheet';

type Release = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'clientX' | 'clientY'>;
let open: ActionSheetHandle | null = null;

/**
 * How many of a pile that was dragged, by the key that is down when it is let go: the whole pile, with Shift one, and with
 * Ctrl (or Cmd) the player is asked (#1127). Enter takes the number that stands there. Nothing moves when the question is closed.
 */
export function askHowMany(count: number, { shiftKey, ctrlKey, metaKey, clientX, clientY }: Release, move: (amount: number) => void): void {
  open?.close();
  if (count <= 1 || !ctrlKey && !metaKey) { move(shiftKey ? 1 : count); return; }
  let amount = count;
  const enter = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.target instanceof Element && event.target.matches('.cancel')) return;
    event.preventDefault();
    event.stopImmediatePropagation(); // It also opens the chat, and presses the button that has the focus.
    if (event.repeat) return;
    sheet.close();
    move(amount);
  };
  window.addEventListener('keydown', enter, true);
  const sheet = open = showActionSheet({
    title: 'How many?', amount: { value: count, max: count, changed: value => { amount = value; } },
    actions: [{ label: 'Move', onSelect: () => move(amount) }], mouse: { x: clientX, y: clientY },
    onClose: () => {
      window.removeEventListener('keydown', enter, true);
      open = null;
    },
  });
  sheet.el.querySelector('input')!.focus();
}

/** When the character leaves the game. */
export const closeHowMany = (): void => open?.close();
