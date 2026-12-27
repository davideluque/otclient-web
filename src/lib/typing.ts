/**
 * Windows with fields or buttons of their own: while the focus is in one, its keys are not for the game. Not the ones
 * that stand beside the game, like Battle: who has just clicked a monster there needs the hotkeys at once.
 */
const windows = 'dialog,[role="dialog"],[data-pad-dialog],.full-chat,.death-dialog,.action-sheet-backdrop,.settings-pane,.shop-pane,.trade-pane,.text-window';
/** These cover the game while they are open, wherever the focus is. */
const covering = 'dialog[open],[data-pad-dialog],.full-chat.open,.death-dialog,.action-sheet-backdrop';

/** Something on top of everything, that closes by itself with Escape. */
export const covered = (): boolean => !!document.querySelector(covering);

/** Whether keys go to a text field or an open window now, and not to the game. */
export const takesKeys = (el: Element | null): boolean => !!document.querySelector(covering)
  || el instanceof HTMLElement && (el.isContentEditable || el.matches('textarea,input,select') || !!el.closest(windows));
