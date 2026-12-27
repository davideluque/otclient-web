/**
 * Windows with fields or buttons of their own: while the focus is in one, its keys are not for the game. Not the ones
 * that stand beside the game, like Battle: who has just clicked a monster there needs the hotkeys at once.
 */
const windows = 'dialog,[role="dialog"],[data-pad-dialog],.full-chat,.death-dialog,.action-sheet-backdrop,.settings-pane,.shop-pane,.trade-pane,.text-window';
/** These cover the game while they are open, wherever the focus is. */
const covering = 'dialog[open],[data-pad-dialog],.full-chat.open,.death-dialog,.action-sheet-backdrop';
/** So do these. The focus says nothing about them: Safari on a Mac gives a button none when it is clicked. */
const opened = '.settings-pane.open,.shop-pane:not([hidden]),.trade-pane,.text-window.open,.changelog-pane.open,.list-window.open,.map-screen';

const within = (el: Element | null): boolean => !!document.querySelector(covering)
  || el instanceof HTMLElement && (el.isContentEditable || el.matches('textarea,input,select') || !!el.closest(windows));

/** Whether keys go to a text field or an open window now, and not to the game. */
export const takesKeys = (el: Element | null): boolean => within(el) || !!document.querySelector(opened);

/** The same for Escape. With the focus outside, a window does not hear it: then it is for whoever closes the windows. */
export const takesEscape = within;

/** A button or the page itself, while a window is open over it. A field, and what is in a window, is not behind it. */
export const behindWindow = (el: Element | null): boolean => !within(el) && !!document.querySelector(opened)
  && !el?.closest(opened) && !el?.closest('.vip-list,.game-menu-pane');
