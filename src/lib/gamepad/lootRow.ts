import './lootRow.css';
import { amountText } from '../items/itemAmount';
import type { MapTileItem } from '../net/common/types';
import { LOOT_COLUMNS, type LootView } from './looting';

/** Bodies side by side, where there is room for them, and rows of items in one body. */
const SHOWN = 3, ROWS = 3;

export interface LootRowHost {
  renderThumb(id: number, count?: number): HTMLCanvasElement | null;
  /** What the item is called, or a word for what it is. */
  describe(item: MapTileItem): string;
  isStackable(id: number): boolean;
  /** A mouse or finger: takes this one. */
  pick(windowId: number, item: MapTileItem): void;
  close(): void;
}

/** The bodies being looted, side by side at the bottom centre (#766). Gold and bright only while the buttons take. */
export function createLootRow(host: LootRowHost) {
  const el = document.createElement('section');
  el.className = 'loot-row';
  el.hidden = true;
  el.setAttribute('aria-label', 'Loot');
  document.body.appendChild(el);
  let view: LootView = { windows: [], selected: null, taking: new Set() };
  let first = 0, shown = SHOWN;

  const make = (tag: string, className: string, parent: HTMLElement, text = '') => {
    const created = parent.appendChild(document.createElement(tag));
    created.className = className;
    created.textContent = text;
    return created;
  };

  /** Draws the row, and once more when another number of bodies fits beside the chat. */
  function draw() {
    render();
    const body = el.querySelector<HTMLElement>('.loot-body')?.offsetWidth;
    const fits = body && el.clientWidth ? Math.max(1, Math.min(SHOWN, Math.floor(el.clientWidth / body))) : shown;
    if (fits !== shown) { shown = fits; render(); }
  }
  function render() {
    const { windows, selected, taking } = view;
    el.hidden = !windows.length;
    el.classList.toggle('in-hand', !!selected);
    el.replaceChildren();
    if (!windows.length) { first = 0; return; }
    const at = selected ? windows.indexOf(selected.window) : first;
    first = Math.max(0, Math.min(Math.max(at - shown + 1, Math.min(first, at)), windows.length - shown));
    const row = make('div', 'loot-bodies', el);
    for (const window of windows.slice(first, first + shown)) {
      const box = make('div', 'loot-body', row), items = window.open?.items ?? [];
      box.classList.toggle('selected', selected?.window === window);
      make('p', 'loot-name', box, window.open?.name ?? '');
      const grid = make('div', 'loot-items', box);
      const line = selected?.window === window ? Math.floor(items.indexOf(selected.item) / LOOT_COLUMNS) : 0;
      const top = Math.max(0, line - ROWS + 1) * LOOT_COLUMNS;
      items.slice(top, top + ROWS * LOOT_COLUMNS).forEach(item => {
        const cell = make('button', 'loot-item', grid) as HTMLButtonElement;
        cell.type = 'button';
        cell.tabIndex = -1;
        cell.setAttribute('aria-label', host.describe(item));
        cell.classList.toggle('taking', taking.has(item));
        if (selected?.item === item) cell.setAttribute('aria-current', 'true');
        const picture = host.renderThumb(item.id, item.count);
        if (picture) cell.appendChild(picture);
        const amount = amountText(item, host.isStackable);
        if (amount) make('span', 'loot-count', cell, amount);
        cell.addEventListener('click', () => { if (window.id !== null) host.pick(window.id, item); });
      });
      const below = items.length - top - ROWS * LOOT_COLUMNS;
      if (window.open && !items.length) make('p', 'loot-empty', box, 'Empty');
      else if (below > 0) make('p', 'loot-empty', box, below + ' more');
    }
    const after = windows.length - first - shown;
    const help = make('p', 'loot-help', el);
    if (first) make('span', 'loot-more', help, '‹ ' + first);
    if (selected) make('b', '', help, host.describe(selected.item)); // The buttons themselves say Take and Close.
    else help.append('D-pad: choose');
    if (after > 0) make('span', 'loot-more', help, after + ' ›');
    const close = make('button', 'loot-close', help, 'Close') as HTMLButtonElement;
    close.type = 'button';
    close.addEventListener('click', () => host.close());
  }

  return {
    el,
    show(next: LootView) { view = next; draw(); },
    destroy() { el.remove(); },
  };
}
