import { buttonName, combo } from './buttonNames';

export interface LootHelp {
  /** With several windows open: which one this is, and the player's binding for the next one, or "". */
  window: { index: number; count: number; next: string } | null;
  /** The selected item in words, or null when the window is empty. */
  item: string | null;
  /** What a tap on cross does with it, or null for nothing. */
  verb: string | null;
  /** The attack button opened this body: it takes everything. */
  looting: boolean;
  /** Closes with one press, unlike a bag the player carries. */
  onGround: boolean;
  hasParent: boolean;
}

/** On a window that does not have the controls: how to close it while playing (#832). */
export function drawCloseHint(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pad-loot-close';
  const key = document.createElement('kbd');
  key.className = 'pad-badge';
  key.textContent = key.dataset.hold = buttonName('circle');
  el.append(key, ' Hold: Close');
  return el;
}

/** The buttons of the focused container window, drawn on the window itself (#699). */
export function drawLootHelp({ window, item, verb, looting, onGround, hasParent }: LootHelp): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pad-loot-help';
  const line = (className: string, ...parts: Array<string | Node>) => {
    const row = el.appendChild(document.createElement('div'));
    row.className = className;
    row.append(...parts);
  };
  const badge = (text: string) => {
    const key = document.createElement('kbd');
    key.className = 'pad-badge';
    key.textContent = text;
    return key;
  };
  const list = (className: string) => {
    const made = document.createElement('ul');
    made.className = className;
    return made;
  };
  /** `hold`: what holding the button does; then its ring fills on this badge. */
  const entry = (to: HTMLElement, keys: string, tap: string, hold = '') => {
    const key = badge(keys);
    if (hold) key.dataset.hold = keys;
    const text = !hold ? tap : tap ? tap + ', hold: ' + hold : 'Hold: ' + hold;
    to.appendChild(document.createElement('li')).append(key, ' ' + text);
  };

  if (window) line('pad-loot-switch', 'Window ' + window.index + ' of ' + window.count, ...(window.next ? [' · ', badge(window.next), ' Next'] : []));
  line('pad-loot-item', item ?? 'Empty');
  const main = list('pad-loot-main'), minor = list('pad-loot-minor');
  if (item !== null) {
    if (looting) entry(main, buttonName('cross'), 'Take all');
    else entry(main, buttonName('cross'), verb ?? '', 'Move');
    entry(main, buttonName('square'), 'Take');
    if (!looting) entry(main, buttonName('create'), 'Take all');
    entry(minor, buttonName('triangle'), 'More');
  }
  if (onGround) entry(main, buttonName('circle'), 'Close');
  else entry(main, buttonName('circle'), 'Back', 'Close');
  if (hasParent) entry(minor, combo('l1', 'circle'), 'Up a level');
  el.append(main);
  if (minor.childElementCount) el.append(minor);
  return el;
}
