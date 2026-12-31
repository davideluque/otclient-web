import './inventoryPage.css';
import { amountControls } from './actionSheet';
import { markBagCell, markWornCell } from './itemDrag';
import { WORN_GRID } from './inventoryPane';
import { ANY_SLOT } from './net/common/virtualPosition';
import { paneSlot } from './openPanes';
import { fitGridRows, watchFade } from './ui/gamePanel';
import { onPress, watchReleases, type Press } from './ui/holdPress';
import { onMousePress } from './ui/mousePress';
import type { MousePress } from './ui/mouseRules';

export interface PageCell {
  picture(): HTMLElement | null;
  count: number;
  selected: boolean;
  tap(): void;
  menu(press: Press): void;
  mouse(press: MousePress, event: MouseEvent): void;
}
export interface PageSection {
  kind: 'worn' | 'body' | 'pack' | 'other';
  id?: number;
  name: string;
  detail?: string;
  field?: boolean;
  up?(): void;
  cells: (PageCell | null)[];
}
export interface PageChoice {
  name: string;
  picture(): HTMLElement | null;
  amount: number;
  max: number;
  verb: string;
  change(amount: number): void;
  use?(): void;
  self?(): void;
  drop(aim: boolean): void;
  more(): void;
}

let current: (() => void) | null = null, backing = false;
function putEntry() {
  if (!history.state?.inventory) history.pushState({ inventory: true }, '');
}
function popped() {
  if (backing) {
    // The player may already have opened the page again while history.back() was pending.
    backing = false;
    if (current) putEntry();
  } else {
    const close = current;
    current = null;
    close?.();
  }
  if (!current) window.removeEventListener('popstate', popped);
}

export function createInventoryPage(parent: HTMLElement, close: () => void) {
  function make<K extends keyof HTMLElementTagNameMap>(tag: K, into: HTMLElement, style: string, text = '') {
    const el = into.appendChild(document.createElement(tag));
    el.className = style;
    el.textContent = text;
    return el;
  }
  function button(into: HTMLElement, style: string, text: string, tap: () => void, hold?: () => void) {
    const el = make('button', into, 'gp-button ' + style, text);
    el.type = 'button';
    onPress(el, tap, hold, true);
    return el;
  }
  const el = make('section', parent, 'gp-panel inventory-page');
  el.tabIndex = -1;
  el.setAttribute('role', window.matchMedia('(pointer: coarse)').matches ? 'dialog' : 'region');
  el.setAttribute('aria-label', 'Inventory');
  el.addEventListener('contextmenu', event => event.preventDefault());
  el.addEventListener('mousedown', event => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); });
  el.addEventListener('click', event => {
    if (event.detail && event.target instanceof HTMLInputElement) el.focus({ preventScroll: true });
  });
  const head = make('div', el, 'gp-head');
  const title = make('h2', head, 'gp-title', 'Inventory');
  const room = make('div', el, 'room');
  const middle = make('div', room, 'gp-list');
  const fit = () => fitGridRows(middle, middle.querySelector('.heading'));
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  size?.observe(room);
  const stopFade = watchFade(middle);
  make('div', el, 'inventory-messages');
  const bar = make('div', el, 'bar');
  const info = make('div', bar, 'info');
  const amount = make('div', bar, 'gp-stepper');
  const actions = make('div', bar, 'actions');
  const slot = paneSlot(close, 'inventory');
  const releases = watchReleases();
  current = close;
  if (!backing) putEntry();
  window.addEventListener('popstate', popped);
  const stopMouse: (() => void)[] = [];

  function cell(grid: HTMLElement, section: PageSection, index: number) {
    if (index < 0) { make('span', grid, ''); return; }
    const item = section.cells[index];
    const box = make('div', grid, section.kind === 'worn' ? 'slot' : 'cell');
    if (section.kind === 'worn') markWornCell(box, index + 1);
    else if (section.id !== undefined) markBagCell(box, section.id, index);
    if (!item) { onPress(box, clear); return; }
    box.classList.add('filled');
    box.classList.toggle('selected', item.selected);
    const picture = item.picture();
    if (picture) box.appendChild(picture);
    if (item.count > 1) make('b', box, 'count', String(item.count));
    stopMouse.push(onMousePress(box, item.mouse).destroy);
    onPress(box, item.tap, item.menu);
  }

  let clear: () => void;
  function draw(sections: PageSection[], unselect: () => void) {
    clear = unselect;
    const { scrollLeft, scrollTop } = middle;
    middle.classList.toggle('has-up', sections.some(section => section.up));
    const previous = middle.querySelector<HTMLElement>('.other')?.dataset.containerId;
    for (const stop of stopMouse.splice(0)) stop();
    middle.replaceChildren();
    for (const section of sections) {
      const box = make('section', middle, section.kind);
      if (section.id !== undefined) box.dataset.containerId = String(section.id);
      if (section.field && section.id !== undefined) markBagCell(box, section.id, ANY_SLOT);
      const label = make('div', box, 'heading');
      if (section.up) button(label, 'up', '‹', section.up).setAttribute('aria-label', 'Up');
      make('span', label, 'gp-label name', section.name);
      make('span', label, 'gp-soft', section.detail);
      const grid = make('div', box, 'grid');
      if (section.kind === 'worn') WORN_GRID.forEach(slot => cell(grid, section, slot - 1));
      else section.cells.forEach((_, i) => cell(grid, section, i));
    }
    fit();
    middle.scrollTop = scrollTop;
    middle.scrollLeft = scrollLeft;
    const other = middle.querySelector<HTMLElement>('.other');
    if (other && previous !== other.dataset.containerId) {
      middle.scrollLeft = Math.min(middle.querySelector<HTMLElement>('.pack')!.offsetLeft, middle.scrollWidth - middle.clientWidth);
      other.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  const crossButton = button(actions, 'close', '✕', close);
  crossButton.setAttribute('aria-label', 'Close inventory');
  function choose(choice: PageChoice | null) {
    // A hold opens the menu before the finger lifts. Keep the list still until then.
    releases.whenUp(() => {
      fillBar(choice);
      fit();
      showSelected();
    });
  }
  function showSelected() {
    const selected = middle.querySelector('.selected');
    if (!selected) return;
    const list = middle.getBoundingClientRect(), cell = selected.getBoundingClientRect();
    const fade = parseFloat(getComputedStyle(middle).getPropertyValue('--gp-fade')) || 0;
    if (cell.bottom > list.bottom - fade) middle.scrollTop += Math.ceil(cell.bottom - list.bottom + fade);
    else if (cell.top < list.top + fade) middle.scrollTop -= Math.ceil(list.top + fade - cell.top);
    if (cell.right > list.right) middle.scrollLeft += Math.ceil(cell.right - list.right);
    else if (cell.left < list.left) middle.scrollLeft -= Math.ceil(list.left - cell.left);
  }
  // Turning the phone moves the list.
  const turned = () => { requestAnimationFrame(showSelected); };
  window.addEventListener('resize', turned);
  function fillBar(choice: PageChoice | null) {
    info.replaceChildren();
    amount.replaceChildren();
    actions.replaceChildren();
    const use = button(actions, 'use', choice?.verb ?? 'Use', () => choice?.use?.(), choice?.self);
    if (choice?.self) make('small', use, '', 'hold: on you');
    const drop = button(actions, 'drop', '', () => choice?.drop(false), () => choice?.drop(true));
    const label = make('span', drop, '', 'Drop');
    make('small', drop, '', 'hold: where');
    const more = button(actions, 'more', 'More', () => choice?.more());
    actions.appendChild(crossButton);
    use.disabled = !choice?.use;
    drop.disabled = more.disabled = !choice;
    if (!choice) return;
    const art = make('span', info, 'gp-item');
    const picture = choice.picture();
    if (picture) art.appendChild(picture);
    const words = make('div', info, 'gp-label');
    make('div', words, 'gp-label', choice.name);
    if (choice.max < 2) return;
    const output = make('output', words, 'gp-soft');
    amount.append(...amountControls({ value: choice.amount, max: choice.max, changed: value => {
      output.textContent = value + ' of ' + choice.max;
      label.textContent = 'Drop ' + value;
      choice.change(value);
    } }));
  }

  function visible(on: boolean) {
    el.hidden = !on;
    releases.ignoreRelease();
    slot.set(on);
    document.documentElement.classList.toggle('sorting', on);
    if (on) el.focus({ preventScroll: true });
  }
  visible(true);
  return {
    draw, choose, visible,
    attacked(on: boolean) {
      title.textContent = on ? 'Attacked!' : 'Inventory';
      el.classList.toggle('attacked', on);
    },
    destroy() {
      visible(false);
      releases.destroy();
      window.removeEventListener('resize', turned);
      for (const stop of stopMouse) stop();
      size?.disconnect();
      stopFade();
      el.remove();
      if (current !== close) return;
      current = null;
      if (backing) return;
      if (!history.state?.inventory) { window.removeEventListener('popstate', popped); return; }
      backing = true;
      history.back();
    },
  };
}
