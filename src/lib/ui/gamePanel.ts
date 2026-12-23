import './fonts.css';
import './gamePanel.css';

/**
 * Parts every game panel shares (#749). One button pattern on all of them:
 * the shoulders change the tab, the triggers change the selected value,
 * the right face button goes back.
 */
export type PanelButton = 'cross' | 'circle' | 'square' | 'triangle' | 'l1' | 'r1' | 'l2' | 'r2' | 'options' | 'create';
/** Names a button on the pad in use. It comes from the controller, which loads later. */
export type PanelButtonName = (button: PanelButton) => string;

/** What the controller sends to a `[data-pad-input]` surface as a cancelable `pad-input` event. */
export type PadInput = 'up' | 'right' | 'down' | 'left' | 'activate' | 'back' | 'l1' | 'r1' | 'l2' | 'r2' | 'square' | 'triangle';
export interface PadInputDetail { input: PadInput; repeat: boolean }

export function keyBadge(name: string): HTMLElement {
  const key = document.createElement('span');
  key.className = name.length === 1 ? 'gp-key round' : 'gp-key';
  key.textContent = name;
  return key;
}

export type Hint = readonly [buttons: readonly PanelButton[], label: string];
/** The panel's single line of button hints; empty without a controller. */
export function showHints(line: HTMLElement, name: PanelButtonName | null, hints: readonly Hint[]): void {
  line.replaceChildren();
  if (!name) return;
  for (const [buttons, label] of hints) {
    const text = document.createElement('span');
    text.textContent = label;
    line.append(...buttons.map(button => keyBadge(name(button))), text);
  }
}

/** Calls back when a pad is picked up or put down, or its buttons get other names. */
export function onPadChange(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-pad-family'] });
  return () => observer.disconnect();
}

/** Fades the edge where a list goes on. Call it after filling or scrolling the list. */
export function updateFade(list: HTMLElement): void {
  list.classList.toggle('more-above', list.scrollTop > 1);
  list.classList.toggle('more-below', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
}

/** Keeps the selected row in the middle of a long list, clear of the fades. */
export function keepInView(list: HTMLElement, row: HTMLElement): void {
  list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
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
