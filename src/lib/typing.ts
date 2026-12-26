/** Whether keys go to a text field or an open window now, and not to the game. */
export const takesKeys = (el: Element | null): boolean => el instanceof HTMLElement
  && (el.isContentEditable || el.matches('textarea,input,select') || !!el.closest('dialog,[role="dialog"]'));
