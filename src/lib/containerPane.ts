/**
 * Container windows — one compact window per open container (corpse,
 * bag, depot), stacked vertically on the left edge under the minimap
 * (the inventory cross owns the right edge). Self-contained component
 * (joystick.ts pattern): factory, injected styles, explicit handle.
 *
 * Cells are real DOM above the canvas, so taps land here instead of
 * walking the player — same reason the other overlays are DOM.
 */

import './smallBags.css';
import { VIEWPORT_EVENT } from './jamera/viewport';
import { createIcon } from './ui/icon';
import { fitGridRows, updateFade } from './ui/gamePanel';
import { containerCells, windowNames, type OpenContainer } from './containers';
import type { MapTileItem } from './net/common/types';
import { amountText } from './items/itemAmount';
import { makeDraggable } from './draggable';
import { ANY_SLOT } from './net/common/virtualPosition';
import { markBagCell } from './itemDrag';
import { closeWholeBattle, dockedOr, paneSlot, type PaneSlot } from './openPanes';
import { onPress, type Press } from './ui/holdPress';
import { onMousePress } from './ui/mousePress';
import type { MousePress } from './ui/mouseRules';

export interface ContainerPaneOptions {
  /**
   * Render an item graphic for a cell (a canvas the cell scales to
   * fit). Return null to fall back to the textual #id label — also the
   * behavior when the option is absent (gallery, pre-asset mounts).
   */
  renderThumb?: (itemId: number, count?: number) => HTMLCanvasElement | null;
  onClose?: (cid: number) => void;
  onUp?: (cid: number) => void;
  /** `press` is null for a key. */
  onItemTap?: (cid: number, slot: number, item: MapTileItem, press: Press | null) => void;
  /** A press that stays, with a finger or a pointer that has only one button. */
  onItemHold?: (cid: number, slot: number, item: MapTileItem, press: Press) => void;
  /** The other presses of a mouse; without it there is only the left button. */
  onItemMouse?: (cid: number, slot: number, item: MapTileItem, press: MousePress, event: MouseEvent) => void;
  /** A line under the items, or nothing. */
  note?: (container: OpenContainer) => string | null;
}

/** On a phone they stand in the order given (smallBags.css). `beside`: opens the backpack beside the only window. */
export interface SmallWindows { beside?: () => void }

export interface ContainerPaneHandle {
  readonly el: HTMLElement;
  /** `names`: what stands above each, by the number of its window. */
  update(containers: readonly OpenContainer[], names?: ReadonlyMap<number, string>, onPhone?: SmallWindows): void;
  destroy(): void;
}

const STYLE_ID = 'container-pane-style';
const GRID_COLUMNS = 4;
/** Two windows, the right one with something in it. */
const BESIDE = [{ d: 'M3 5h8v14H3zM13 5h8v14h-8zM15 7v10h4V7z', evenOdd: true }];

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .container-pane {
      position: fixed; top: 35%; left: calc(12*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px))); z-index: 30;
      --cell: calc(46*var(--px));
      display: flex; flex-direction: column; scroll-snap-type: y mandatory;
      max-height: 55vh; overflow-y: auto;
      font-family: var(--gp-font); font-weight: 700; user-select: none;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .container-pane > * + * { margin-top: calc(8*var(--px)); }
    /* In a long column each pair takes one page, even beside a short field. */
    .container-pane.crowded {
      display: grid; grid-auto-rows: calc(27.5vh - 4*var(--px)); grid-row-gap: calc(8*var(--px)); align-items: start;
    }
    .container-pane.crowded > * + * { margin-top: 0; }
    .container-pane .window {
      display: flex; flex: none; flex-direction: column; box-sizing: border-box; scroll-snap-align: start;
      max-height: var(--window-room, 55vh);
      background: var(--gp-surface); border: 1px solid var(--gp-frame);
      border-radius: calc(4*var(--px)); padding: calc(8*var(--px));
    }
    .container-pane .window:not(:only-child) { --window-room: calc(27.5vh - 4*var(--px)); }
    .container-pane .head {
      display: flex; flex: none; align-items: center;
      color: var(--gp-gold); font-size: 0.9rem; padding-bottom: calc(6*var(--px));
    }
    .container-pane .head > * + * { margin-left: calc(6*var(--px)); }
    .container-pane .head .name {
      flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .container-pane .head .name::first-letter { text-transform: uppercase; }
    .container-pane .head button {
      background: var(--gp-raised); border: 1px solid var(--gp-frame);
      border-radius: 3px; color: var(--gp-text); font-size: 0.75rem;
      width: calc(26*var(--px)); height: calc(26*var(--px)); padding: 0; cursor: pointer;
    }
    .container-pane .grid {
      display: grid; grid-template-columns: repeat(${GRID_COLUMNS}, var(--cell));
      grid-auto-rows: var(--cell); gap: calc(4*var(--px)); overflow-x: hidden; overflow-y: auto;
      scroll-snap-type: y mandatory; min-height: var(--cell);
    }
    .container-pane:not(.small) .grid.many { min-height: calc(2*var(--cell) + 4*var(--px)); }
    .container-pane:not(.small) .grid.scrolls { padding-right: calc(12*var(--px)); }
    .container-pane:not(.small) .grid::-webkit-scrollbar { width: calc(10*var(--px)); }
    .container-pane:not(.small) .grid::-webkit-scrollbar-thumb { background: var(--gp-soft); }
    .container-pane .cell {
      scroll-snap-align: start;
      background: var(--gp-sunken); border: 1px solid var(--gp-divider);
      border-radius: 3px; position: relative; padding: 0;
      display: flex; align-items: center; justify-content: center;
      color: var(--gp-text); font-size: max(var(--readable), .6rem); text-align: center;
    }
    .container-pane .note { flex: none; max-width: calc(196*var(--px)); margin: calc(6*var(--px)) 0 0; color: var(--gp-soft); font-size: max(var(--readable), .7rem); }
    .container-pane .cell.filled {
      border-color: var(--gp-frame); cursor: pointer;
    }
    .container-pane .cell .count {
      position: absolute; right: 2px; bottom: 1px;
      font-size: max(var(--readable), .6rem); color: #fff; text-shadow: 0 1px 1px #000;
    }
  `;
  document.head.appendChild(style);
}

/** One place in a bag, with what lies in it and what a press on that does. */
export function createBagCell(container: OpenContainer, slot: number, opts: ContainerPaneOptions, cleanup: (() => void)[]): HTMLElement {
  const item = container.items[slot];
  if (!item) {
    const empty = document.createElement('div');
    empty.className = 'cell';
    markBagCell(empty, container.id, slot);
    return empty;
  }
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell filled';
  markBagCell(cell, container.id, slot);
  // First: it keeps a click from the taps that has had its answer.
  if (opts.onItemMouse) cleanup.push(onMousePress(cell, (press, event) => opts.onItemMouse?.(container.id, slot, item, press, event)).destroy);
  // Drawn a moment ago, it can lie further up by now, or be gone.
  const now = (then: (at: number) => void): void => {
    const at = container.items.indexOf(item);
    if (at >= 0) then(at);
  };
  onPress(cell, press => now(at => opts.onItemTap?.(container.id, at, item, press)), press => now(at => opts.onItemHold?.(container.id, at, item, press)), !opts.onItemMouse);
  const thumb = opts.renderThumb?.(item.id, item.count) ?? null;
  if (thumb) {
    thumb.style.cssText = 'position:absolute;top: 2px; right: 2px; bottom: 2px; left: 2px;width:calc(100% - 4px);height:calc(100% - 4px);object-fit:contain;image-rendering:pixelated;';
    cell.appendChild(thumb);
  } else {
    cell.textContent = `#${item.id}`;
  }
  const amount = amountText(item);
  if (amount) {
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = amount;
    cell.appendChild(count);
  }
  return cell;
}

export function createContainerPane(
  parent: HTMLElement = document.body,
  opts: ContainerPaneOptions = {},
): ContainerPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'container-pane';
  el.style.display = 'none';
  parent.appendChild(el);
  el.addEventListener('contextmenu', event => event.preventDefault());

  const headerButton = (text: string, name: string, onTap: () => void): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', name);
    button.addEventListener('click', onTap);
    return button;
  };

  const cleanup: (() => void)[] = [];
  const shut = new Set<string>();
  let front = 0, seen = -1;
  /** Up and down a finger scrolls, sideways it drags (itemDrag.ts). Without anything to scroll it drags every way. */
  const measure = (): void => {
    // If even two rows and the heading need more than half the height, put the bags side by side.
    el.classList.remove('one-row');
    if (!el.classList.contains('small') && [...el.children].some(win => win.scrollHeight > win.clientHeight + 1)) el.classList.add('one-row');
    const grids = el.querySelectorAll<HTMLElement>('.grid');
    for (const grid of grids) {
      fitGridRows(grid);
      grid.classList.toggle('scrolls', grid.scrollHeight > grid.clientHeight + 1);
      updateFade(grid);
    }
    // No half of a button beside a window: they are all back when it closes.
    const switches = document.querySelector('body > .combat-buttons');
    if (!switches) return;
    const { left, right, top, bottom } = switches.getBoundingClientRect();
    document.documentElement.classList.toggle('bag-on-switches', el.classList.contains('small') && [...el.children].some(win => {
      const box = win.getBoundingClientRect();
      return box.left < right && box.right > left && box.top < bottom && box.bottom > top;
    }));
  };
  const placed = (): void => { requestAnimationFrame(measure); };
  window.addEventListener(VIEWPORT_EVENT, placed);
  const renderWindow = (container: OpenContainer, title: string, onPhone?: SmallWindows): HTMLElement => {
    const win = document.createElement('div');
    win.className = container.field ? 'window field' : 'window';
    win.dataset.containerId = String(container.id);
    win.dataset.bag = [container.id, container.itemId, container.name, container.hasParent].join();
    const head = document.createElement('div');
    head.className = 'head';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = title;
    head.appendChild(name);
    if (onPhone || container.field) markBagCell(win, container.id, ANY_SLOT);
    if (onPhone && !container.field) {
      const thumb = opts.renderThumb?.(container.itemId);
      if (thumb) { thumb.classList.add('thumb'); head.prepend(thumb); }
    }
    if (container.hasParent) {
      const up = headerButton(onPhone ? '‹' : '⬆', 'Up', () => opts.onUp?.(container.id));
      if (onPhone) { up.className = 'up'; head.prepend(up); } else head.appendChild(up);
    }
    if (onPhone?.beside) {
      win.classList.add('three-buttons');
      const beside = head.appendChild(headerButton('', 'Beside the backpack', onPhone.beside));
      beside.className = 'beside';
      beside.appendChild(createIcon(BESIDE, 'button-icon'));
    }
    const close = head.appendChild(headerButton('✕', 'Close', () => opts.onClose?.(container.id)));
    close.classList.add('gp-touch'); // A controller in use hides it.
    cleanup.push(makeDraggable(el, head, 'bags'));
    // In a column of the computer the title folds the window, so there is room for another one.
    const key = win.dataset.bag!;
    win.classList.toggle('shut', shut.has(key) && !!el.closest('.side'));
    head.addEventListener('click', event => {
      if (!el.closest('.side') || event.target instanceof Element && event.target.closest('button')) return;
      if (!shut.delete(key)) shut.add(key);
      win.classList.toggle('shut', shut.has(key));
    });
    const grid = document.createElement('div');
    grid.className = onPhone ? 'grid gp-list' : 'grid';
    grid.addEventListener('scroll', () => updateFade(grid), { passive: true });
    const cells = containerCells(container);
    grid.classList.toggle('many', cells > GRID_COLUMNS);
    for (let slot = 0; slot < cells; slot++) {
      grid.appendChild(createBagCell(container, slot, opts, cleanup));
    }
    win.append(head, grid);
    const text = opts.note?.(container);
    if (text) {
      const note = win.appendChild(document.createElement('p'));
      note.className = 'note';
      note.textContent = text;
    }
    return win;
  };

  const open = new Map<number, PaneSlot>();
  /** On a phone the whole battle list stands where the second window is. */
  const inPlaceOfBattle = (id: number): boolean => el.classList.contains('small') && shown.length > 1 && shown[1].id === id;
  const noteOpen = (ids: readonly number[]): void => {
    for (const [id, slot] of open) if (!ids.includes(id)) { slot.set(false); open.delete(id); }
    for (const id of ids) {
      if (open.has(id)) continue;
      const slot = paneSlot(() => opts.onClose?.(id), () => dockedOr(inPlaceOfBattle(id) ? 'inventory' : undefined)());
      slot.set(true);
      open.set(id, slot);
      front = id;
    }
    if (!open.has(front)) front = Math.max(...ids);
  };

  let shown: readonly OpenContainer[] = [];
  return {
    el,
    update: (containers, names, onPhone) => {
      // Another bag can open in the same window. A change to its contents keeps the same bag.
      if (containers.some(bag => !shown.includes(bag))) closeWholeBattle();
      shown = containers;
      noteOpen([...containers].map(container => container.id));
      el.classList.toggle('small', !!onPhone);
      el.classList.toggle('crowded', !onPhone && containers.length > 2);
      const sorted = onPhone ? containers : [...containers].sort((a, b) => a.id - b.id);
      // replaceChildren resets the pane's scroll; a loot tick must not
      // yank the list back to the top mid-scroll.
      const scrollTop = el.scrollTop, scrolled = new Map([...el.querySelectorAll<HTMLElement>('.window')].map(win => [win.dataset.bag, win.querySelector('.grid')!.scrollTop]));
      for (const stop of cleanup.splice(0)) stop();
      const titles = names ?? windowNames(sorted);
      el.replaceChildren(...sorted.map(container => renderWindow(container, titles.get(container.id) ?? container.name, onPhone)));
      el.style.display = sorted.length > 0 ? '' : 'none';
      measure();
      el.scrollTop = scrollTop;
      for (const win of el.querySelectorAll<HTMLElement>('.window')) {
        const grid = win.querySelector<HTMLElement>('.grid')!;
        grid.scrollTop = scrolled.get(win.dataset.bag) ?? 0;
        updateFade(grid);
      }
      if (front !== seen) el.querySelector('[data-container-id="' + front + '"]')?.scrollIntoView({ block: 'nearest' });
      seen = front;
    },
    destroy: () => {
      noteOpen([]);
      window.removeEventListener(VIEWPORT_EVENT, placed);
      document.documentElement.classList.remove('bag-on-switches');
      for (const stop of cleanup.splice(0)) stop();
      el.remove();
    },
  };
}
