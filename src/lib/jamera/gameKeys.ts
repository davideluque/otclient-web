/**
 * While a character is in the game, the browser's own keys stay out of it (#1261): F5 loads nothing again, and
 * Ctrl + S saves no page. What a browser never gives to a page, and what full screen adds, is in docs/browser-keys.md.
 */

/** Pressed on purpose, or worth more than the accident: copy and the like, undo, the address, leaving the program. */
const LEFT_TO_BROWSER = /^Key[CVXZLQ]$/;
/** These write or move in a text field, with Ctrl on a Mac and with Cmd or Ctrl elsewhere. The rest is held there too. */
const HELD_IN_FIELD = /^(Digit[1-9]|Key[DFGJNOPRSTUW]|Bracket(Left|Right))$/;
const LETTER_OR_NUMBER = /^(Digit[1-9]|Key[A-Z])$/;
const ARROW = /^Arrow/;

type Press = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Would the browser do something of its own with this key that nobody wants in the middle of a game? */
export function browserKey({ code, ctrlKey, metaKey, altKey, shiftKey }: Press, writing: boolean, mac: boolean): boolean {
  // F11 is full screen and F12 the tools of the browser. Alt + F4 closes the window, and Cmd with an F key is the Mac's.
  if (/^F([1-9]|10)$/.test(code)) return !altKey && !metaKey;
  // Ctrl + Tab and Ctrl + Page Up: only full screen gives them to the page.
  if (ctrlKey && !altKey && !metaKey && /^(Tab|PageUp|PageDown)$/.test(code)) return true;
  // Ctrl and Alt together write a sign on many keyboards, and Ctrl + Cmd belongs to the Mac.
  if (altKey ? ctrlKey || metaKey : ctrlKey && metaKey) return false;
  // Shift is the way out for whoever means it: Ctrl + Shift + R.
  if (ctrlKey || metaKey) {
    if (shiftKey || LEFT_TO_BROWSER.test(code) || metaKey && /^Key[HM]$/.test(code)) return false;
    if (writing) return (mac ? metaKey : ctrlKey) && HELD_IN_FIELD.test(code);
    return LETTER_OR_NUMBER.test(code) || ARROW.test(code) || /^Bracket/.test(code);
  }
  // With an arrow Alt goes back a page, with a number it changes the tab in some browsers, with a letter it opens a menu.
  if (altKey) return writing ? !mac && /^Arrow(Left|Right)$/.test(code) : LETTER_OR_NUMBER.test(code) || ARROW.test(code);
  // Firefox searches the page with these two.
  return !writing && !shiftKey && (code === 'Slash' || code === 'Quote');
}

const held = new WeakSet<Event>();
/** Somebody has dealt with this key already. That the browser may not have it does not count. */
export const dealtWith = (event: Event): boolean => event.defaultPrevented && !held.has(event);

/** Said below the keys of the game. */
export const TAB_KEEPS = 'Ctrl or Cmd + W closes the browser tab. In full screen, Chrome and Edge leave it to the game.';
/** On a TV or phone nobody presses these. */
export const inATab = (): boolean => document.documentElement.classList.contains('computer') && !document.fullscreenElement
  && !window.matchMedia?.('(display-mode: standalone),(display-mode: fullscreen)').matches;

const writesIn = (target: EventTarget | null): boolean => target instanceof HTMLElement
  && (target.isContentEditable || target.matches('input,textarea,select'));

/** Holds the keys, and asks before the page is left. `inGame` is asked at each of them. */
export function keepBrowserOut(inGame: () => boolean, mac = /Mac/.test(navigator.platform)): () => void {
  // First of all, because some windows let no key of theirs go on.
  function keydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || !inGame() || !browserKey(event, writesIn(event.target), mac)) return;
    event.preventDefault();
    held.add(event);
  }
  function leaving(event: BeforeUnloadEvent): void {
    if (!inGame()) return;
    event.preventDefault();
    event.returnValue = true; // Older browsers ask only for this.
  }
  window.addEventListener('keydown', keydown, true);
  window.addEventListener('beforeunload', leaving);
  return () => {
    window.removeEventListener('keydown', keydown, true);
    window.removeEventListener('beforeunload', leaving);
  };
}

/** The letters printed on this keyboard. Some browsers only give us the physical positions. */
export async function keyboardLayout() {
  const { keyboard } = navigator as Navigator & { keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> } };
  try { return await keyboard?.getLayoutMap?.(); } catch { return undefined; }
}
