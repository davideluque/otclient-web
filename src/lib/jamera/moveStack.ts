import { showActionSheet, type ActionSheetHandle } from '../actionSheet';

type Keys = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>;
let open: ActionSheetHandle | null = null;

/**
 * How many of a stack that was dragged. As in OTClient: Shift is one, Ctrl (or Cmd) is all, otherwise the player is asked,
 * and Enter takes the number that stands there. Nothing moves when the question is closed.
 */
export function askHowMany(count: number, keys: Keys, move: (amount: number) => void): void {
  open?.close();
  if (count <= 1 || keys.ctrlKey || keys.metaKey) { move(count); return; }
  if (keys.shiftKey) { move(1); return; }
  let amount = count;
  const sheet = open = showActionSheet({
    title: 'How many?', amount: { value: count, max: count, changed: value => { amount = value; } },
    actions: [{ label: 'Move', onSelect: () => move(amount) }],
    onClose: () => { if (open === sheet) open = null; },
  });
  const slider = sheet.el.querySelector('input')!;
  slider.focus();
  slider.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.repeat) return;
    event.preventDefault();
    event.stopPropagation(); // Enter also opens the chat.
    sheet.close();
    move(amount);
  });
}

/** When the character leaves the game. */
export const closeHowMany = (): void => open?.close();
