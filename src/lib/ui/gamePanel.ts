import './fonts.css';
import './gamePanel.css';

/**
 * Parts every game panel shares (#749). One button pattern on all of them:
 * the shoulders change the tab, the triggers change the selected value,
 * the right face button goes back.
 */
export type PanelButton = 'cross' | 'circle' | 'square' | 'triangle' | 'l1' | 'r1' | 'l2' | 'r2' | 'l3' | 'r3' | 'options' | 'create';
/** Names a button on the pad in use. It comes from the controller, which loads later. */
export type PanelButtonName = (button: PanelButton | 'rstick') => string;

/** What the controller sends to a `[data-pad-input]` surface as a cancelable `pad-input` event. */
export type PadInput = 'up' | 'right' | 'down' | 'left' | 'activate' | 'back' | 'l1' | 'r1' | 'l2' | 'r2' | 'square' | 'triangle' | 'options'
  /** Only where the surface lists the button in `data-pad-holds`; its tap then comes when it is let go (#832). */
  | 'hold-cross' | 'hold-circle' | 'hold-square';
export interface PadInputDetail {
  input: PadInput;
  repeat: boolean;
  /** Arrow keys, of a keyboard or the TV remote: they have no shoulder buttons to change the tab with. */
  keys?: boolean;
}

/** The controller is the input in use, so panels draw its buttons and hide what only a mouse or finger needs. */
export function padInput(): boolean {
  return document.documentElement.classList.contains('pad-input');
}

/**
 * The controller is the input really used last. It differs from padInput() only while the player
 * fixed the look (playStyle.ts): what a press or click does asks this, what is drawn asks padInput().
 */
export function padUsed(): boolean {
  const used = document.documentElement.dataset.padUsed;
  return used === undefined ? padInput() : used === '1';
}

export function keyBadge(name: string): HTMLElement {
  const key = document.createElement('span');
  key.className = name.length === 1 ? 'gp-key round' : 'gp-key';
  key.textContent = name;
  return key;
}

const PRESSED: Partial<Record<Hint[0][number], PadInput>> = {
  cross: 'activate', circle: 'back', square: 'square', triangle: 'triangle', l1: 'l1', r1: 'r1', l2: 'l2', r2: 'r2', options: 'options',
};
/** A TV remote's pointer has no buttons to press: clicking a hint does what its button does. */
function pressOnClick(el: HTMLElement, button: Hint[0][number], holds = false): void {
  // A pointer cannot hold a button: where only a hold does something, the click is that hold.
  const input = holds && button === 'cross' ? 'hold-cross' : PRESSED[button];
  if (!input) return;
  el.addEventListener('mousedown', event => event.preventDefault()); // The selected answer keeps the focus.
  el.addEventListener('click', () => {
    // A panel without `data-pad-input` listens on its line of hints.
    const untaken = (el.closest('[data-pad-input]') ?? el).dispatchEvent(
      new CustomEvent<PadInputDetail>('pad-input', { bubbles: true, cancelable: true, detail: { input, repeat: false } }));
    if (untaken && input === 'activate') (document.activeElement as HTMLElement | null)?.click();
  });
}

const buttonMark = /\{(cross|circle|square|triangle|l[123]|r[123]|options|create)\}/;
/** A text that names buttons as `{cross}`, in plain words. */
export function namedText(text: string, name: PanelButtonName | null): string {
  return text.split(buttonMark).map((part, i) => i % 2 ? name?.(part as PanelButton) ?? part : part).join('');
}
/** Writes a text that names buttons as `{cross}`, with the buttons drawn. */
export function showNamedText(el: HTMLElement, text: string, name: PanelButtonName | null): void {
  el.replaceChildren(...text.split(buttonMark).map((part, i) => i % 2 ? keyBadge(name?.(part as PanelButton) ?? part) : part));
}

let missing: ReadonlySet<string> = new Set();
/** The controller tells which buttons its calibration left out. */
export function setMissingButtons(buttons: readonly string[]): void {
  missing = new Set(buttons);
  document.documentElement.dataset.padMissing = buttons.join(' '); // For onPadChange.
}
/** False for a button that a partly calibrated pad does not have. */
export function padHas(button: Hint[0][number]): boolean { return !missing.has(button); }

/** `hold`: what holding the button does; an empty label means that a tap does nothing. */
export type Hint = readonly [buttons: readonly (PanelButton | 'rstick')[], label: string, hold?: string];
/** From the right edge: a button has the same place in every window, whatever else the window offers (#898). */
const RIGHT: readonly PanelButton[] = ['triangle', 'square', 'circle', 'cross'];
const rank = ([buttons]: Hint): number => (RIGHT as readonly string[]).indexOf(buttons[buttons.length - 1]);
/** The panel's line of button hints, at the bottom right; empty without a controller. Where it breaks, a button keeps its word. */
export function showHints(line: HTMLElement, name: PanelButtonName | null, hints: readonly Hint[]): void {
  line.replaceChildren();
  if (!name) return;
  for (const [buttons, label, hold] of [...hints].sort((a, b) => rank(a) - rank(b))) {
    if (!buttons.every(padHas)) continue;
    const text = document.createElement('span');
    text.textContent = hold ? label ? label + ', hold: ' + hold : 'Hold: ' + hold : label;
    const keys = buttons.map(button => {
      const key = keyBadge(name(button));
      if (hold) key.dataset.hold = name(button); // Its ring fills here.
      pressOnClick(key, button, !label);
      return key;
    });
    pressOnClick(text, buttons[buttons.length - 1], !label);
    const hint = document.createElement('span');
    hint.className = 'gp-hint';
    hint.append(...keys, text);
    line.append(hint);
  }
}

/** Calls back when a pad is picked up or put down, or its buttons get other names or are other ones. */
export function onPadChange(changed: () => void): () => void {
  const root = document.documentElement;
  // Taking away a class that is not there is reported too. Drawing the panel again then would swallow the press on a button.
  const observer = new MutationObserver(records => {
    if (records.some(({ attributeName, oldValue }) => oldValue !== root.getAttribute(attributeName!))) changed();
  });
  observer.observe(root, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'data-pad-family', 'data-pad-missing'] });
  document.addEventListener('pad-input-changed', changed);
  return () => { observer.disconnect(); document.removeEventListener('pad-input-changed', changed); };
}

/** Fades the edge where a list goes on. Call it after filling or scrolling the list. */
export function updateFade(list: HTMLElement): void {
  list.classList.toggle('more-above', list.scrollTop > 1);
  list.classList.toggle('more-below', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
}

/** Keeps the fades right whenever the list scrolls, changes size or gets other rows; `changed` runs then too. */
export function watchFade(list: HTMLElement, changed?: () => void): () => void {
  const update = () => { updateFade(list); changed?.(); };
  list.addEventListener('scroll', update, { passive: true });
  list.addEventListener('input', update); // A letter being written has no rows.
  const rows = new MutationObserver(update);
  rows.observe(list, { childList: true, subtree: true });
  // Opening a hidden list and a larger text size both change the list's size.
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  size?.observe(list);
  return () => { list.removeEventListener('scroll', update); list.removeEventListener('input', update); rows.disconnect(); size?.disconnect(); };
}

/** Round a scrolling grid down to complete rows, including the gaps between them. */
export function fitGridRows(grid: HTMLElement): void {
  const top = grid.scrollTop;
  grid.style.maxHeight = '';
  const height = grid.firstElementChild?.getBoundingClientRect().height;
  if (!height || grid.scrollHeight <= grid.clientHeight + 1) return;
  const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
  const rows = Math.max(1, Math.floor((grid.getBoundingClientRect().height + gap + .5) / (height + gap)));
  grid.style.maxHeight = rows * (height + gap) - gap + 'px';
  grid.scrollTop = top;
}

/** Where a list may stop: on a phone, which has room for few rows, never in the middle of one (--whole-rows in ui/phone.css). */
export function wholeRows(list: HTMLElement, top: number, rowHeight: number): number {
  if (!(rowHeight > 0) || !getComputedStyle(list).getPropertyValue('--whole-rows')) return top;
  return Math.max(0, Math.round(top / rowHeight) * rowHeight);
}

/** Keeps the selected row in the middle of a long list, clear of the fades. */
export function keepInView(list: HTMLElement, row: HTMLElement): void {
  const from = list.getBoundingClientRect(), at = row.getBoundingClientRect();
  // A press scales the row around its centre. Only the resting height is a scroll step.
  list.scrollTop = wholeRows(list, list.scrollTop + at.top + at.height / 2 - from.top - from.height / 2, row.offsetHeight);
  updateFade(list);
}

/**
 * Steps a number between 1 and `max`. A new press past an end wraps, so
 * "all of them" is one press away; holding stops at the end and speeds up.
 */
export function stepAmount(value: number, by: 1 | -1, max: number, held: number): number {
  if (!held) return value + by > max ? 1 : value + by < 1 ? max : value + by;
  const step = held > 20 ? 10 : held > 8 ? 5 : 1;
  return Math.min(max, Math.max(1, value + by * step));
}
