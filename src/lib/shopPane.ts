/**
 * NPC shop window (#742): what the NPC sells and buys, on two tabs. One
 * entry is selected and carries its amount; confirming trades that amount.
 *
 * Rendering only: the pane never talks to the wire. The shop binding
 * feeds it OpenShop state and receives trades back through callbacks.
 */

import type { ShopItem } from './net/common/types';
import type { OpenShop } from './shop';
import { makeDraggable } from './draggable';
import {
  keepInView, keyBadge, onPadChange, padHas, padInput, padUsed, showHints, stepAmount, updateFade, type PadInputDetail, type PanelButtonName,
} from './ui/gamePanel';

export type ShopSide = 'buy' | 'sell';

/** Server-side bound (SHOPMODULE_MAX_WINDOW_AMOUNT); requests above it are rejected. */
export const MAX_AMOUNT = 100;

export interface ShopPaneOptions {
  /** Item graphic for a row (canvas scaled to fit); null → #id text. */
  renderThumb?: (clientItemId: number, subType: number) => HTMLCanvasElement | null;
  /** The player confirmed a trade. */
  onTrade?: (side: ShopSide, item: ShopItem, amount: number) => void;
  onClose?: () => void;
  /** Free capacity in whole ounces, or null while unknown. */
  capacity?: () => number | null;
  /** Names the buttons of the pad in use, or null without one. */
  buttonName?: () => PanelButtonName | null;
}

export interface ShopPaneHandle {
  readonly el: HTMLElement;
  update(shop: OpenShop | null): void;
  /** Gold, capacity or button names changed: draw them again. */
  refresh(): void;
  destroy(): void;
}

const STYLE_ID = 'shop-pane-style';
function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  // Left of the character, who stays in view with the NPC.
  style.textContent = `
    .shop-pane {
      z-index: 60; left: calc(50% + (var(--game-inset-left, 0px) - var(--game-inset-right, 0px)) / 2); transform: translateX(-50%);
      top: calc(var(--game-inset-top, 0px) + 12*var(--px));
      width: min(540*var(--px), calc(100vw - var(--game-inset-left, 0px) - var(--game-inset-right, 0px) - 16*var(--px)));
      max-height: calc(100% - var(--game-inset-top, 0px) - var(--game-inset-bottom, 0px) - 24*var(--px));
    }
    .tv-layout .shop-pane {
      left: 5vw; top: 5vh; transform: none; width: min(calc(540 * var(--gp-u)), 88vw); max-height: 90vh;
    }
    .shop-pane .price { min-width: 5em; margin-left: .7em; text-align: right; white-space: nowrap; }
    .shop-pane .weight { min-width: 4.2em; margin-left: .7em; text-align: right; }
    .shop-pane .total { display: flex; align-items: center; flex: none; min-height: calc(40 * var(--gp-u)); margin-top: calc(6 * var(--gp-u)); }
    .shop-pane .total b { margin-left: .8em; color: var(--gp-gold); white-space: nowrap; }
    .shop-pane .total .gp-button { margin-left: .8em; }
    .shop-pane .summary { display: flex; flex: 1; min-width: 0; align-items: center; }
    /* On a phone the figures stay under the name, clear of the amount buttons on the right. */
    html:not(.tv-layout) .shop-pane { padding: 10px; font-size: 18px; }
    html:not(.tv-layout) .shop-pane .row {
      display: grid; grid-template-columns: 50px auto 1fr auto auto; grid-template-rows: 24px auto;
      height: auto; min-height: 56px; padding: 2px 6px; border-bottom-width: 2px;
    }
    html:not(.tv-layout) .shop-pane .gp-item { grid-area: 1 / 1 / 3 / 2; margin: 0; }
    html:not(.tv-layout) .shop-pane .label { grid-area: 1 / 2 / 2 / 5; }
    html:not(.tv-layout) .shop-pane .owned { grid-area: 2 / 2; width: 3.5em; margin-right: .4em; }
    html:not(.tv-layout) .shop-pane .price { grid-area: 2 / 3; min-width: 0; margin: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
    html:not(.tv-layout) .shop-pane .weight { grid-area: 2 / 4; }
    html:not(.tv-layout) .shop-pane .gp-stepper { grid-area: 1 / 5 / 3 / 6; margin-left: 8px; }
    @media (max-width: 480px) {
      html:not(.tv-layout) .shop-pane .gp-head { flex-wrap: wrap; }
      html:not(.tv-layout) .shop-pane .gp-title { flex-basis: calc(100% - 52px); }
      html:not(.tv-layout) .shop-pane .gp-amount { order: 1; margin: 0 1em 0 0; }
      html:not(.tv-layout) .shop-pane .weight { display: none; }
    }
  `;
  document.head.appendChild(style);
}

const ounces = (hundredths: number): string => (hundredths / 100).toFixed(1) + ' oz';
const gold = (amount: number): string => String(amount).replace(/\B(?=(\d{3})+$)/g, ',') + ' gold';

export function createShopPane(
  parent: HTMLElement = document.body,
  opts: ShopPaneOptions = {},
): ShopPaneHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'shop-pane gp-panel';
  el.dataset.padInput = '';
  el.setAttribute('role', 'dialog');
  el.hidden = true;
  parent.appendChild(el);

  let side: ShopSide = 'buy';
  let shop: OpenShop | null = null;
  let stopDrag: (() => void) | null = null;
  let entries: ShopItem[] = [];
  /** The selected entry of each tab, and the amount it carries. */
  let selected: Record<ShopSide, string | null> = { buy: null, sell: null };
  let amount = 1;
  let held = 0;
  /** The player chose what to sell: the selection stays there. */
  let picked = false;
  /** Where the selected entry stood while the player still had it, or -1. */
  let soldAt = -1;
  let openedAt = 0;

  const make = (tag: string, className: string, parentEl?: HTMLElement): HTMLElement => {
    const created = document.createElement(tag);
    created.className = className;
    parentEl?.appendChild(created);
    return created;
  };
  const head = make('div', 'gp-head', el);
  const title = make('h2', 'gp-title', head);
  const money = make('span', 'gp-amount money', head);
  const capacity = make('span', 'gp-amount capacity', head);
  const close = make('button', 'gp-close', head) as HTMLButtonElement;
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Close shop');
  close.addEventListener('click', () => opts.onClose?.());

  const tabs = make('div', 'gp-tabs', el);
  const tabButtons = (['buy', 'sell'] as const).map(tabSide => {
    const tab = make('button', '', tabs) as HTMLButtonElement;
    tab.type = 'button';
    tab.textContent = tabSide === 'buy' ? 'Buy' : 'Sell';
    tab.dataset.shopSide = tabSide;
    tab.addEventListener('click', () => setSide(tabSide));
    return tab;
  });
  const list = make('div', 'gp-list', el);
  list.tabIndex = 0;
  list.dataset.gpList = '';
  list.setAttribute('role', 'listbox');
  list.addEventListener('scroll', () => updateFade(list));
  const total = make('div', 'total', el);
  const summary = make('div', 'summary', total);
  const confirm = make('button', 'gp-button gp-touch confirm', total) as HTMLButtonElement;
  confirm.type = 'button';
  confirm.addEventListener('click', () => trade());
  const hints = make('p', 'gp-hints', el);

  const keyOf = (item: ShopItem): string => item.serverId + ':' + item.subType;
  const current = (): ShopItem | null => entries.find(item => keyOf(item) === selected[side]) ?? null;
  const owned = (item: ShopItem): number => shop?.goods.get(item.serverId) ?? 0;
  const priceOf = (item: ShopItem): number => side === 'buy' ? item.buyPrice : item.sellPrice;

  /** Why this entry cannot be traded now, or null. */
  function obstacle(item: ShopItem): string | null {
    if (side === 'sell') return owned(item) ? null : 'You have none';
    if ((shop?.money ?? 0) < item.buyPrice) return 'Not enough gold';
    const free = opts.capacity?.() ?? null;
    // Capacity arrives in whole ounces: refuse only what is certainly too heavy.
    if (free !== null && item.weight && item.weight >= (free + 1) * 100) return 'Too heavy';
    return null;
  }
  function most(item: ShopItem): number {
    if (side === 'sell') return Math.max(1, Math.min(MAX_AMOUNT, owned(item)));
    const free = opts.capacity?.() ?? null;
    const affordable = Math.floor((shop?.money ?? 0) / item.buyPrice);
    const carried = free !== null && item.weight ? Math.floor(((free + 1) * 100 - 1) / item.weight) : MAX_AMOUNT;
    return Math.max(1, Math.min(MAX_AMOUNT, affordable, carried));
  }

  function setAmount(next: number): void {
    amount = next;
    draw();
  }
  function step(by: 1 | -1, repeat: boolean): void {
    held = repeat ? held + 1 : 0;
    const item = current();
    if (item) setAmount(stepAmount(amount, by, most(item), held));
  }
  function select(item: ShopItem | undefined): void {
    if (!item || keyOf(item) === selected[side]) return;
    selected[side] = keyOf(item);
    if (side === 'sell') picked = true;
    if (side === 'sell') soldAt = owned(item) ? entries.indexOf(item) : -1;
    setAmount(1);
    reveal();
  }
  function move(by: 1 | -1, repeat: boolean): void {
    const at = entries.findIndex(item => keyOf(item) === selected[side]) + by;
    if (at >= 0 && at < entries.length) select(entries[at]);
    else if (!repeat) select(entries[at < 0 ? entries.length - 1 : 0]);
  }
  function setSide(next: ShopSide): void {
    if (side === next) return;
    side = next;
    amount = 1; // an amount chosen for buying is not one for selling
    fill();
  }
  function trade(): void {
    const item = current();
    if (item && !obstacle(item)) opts.onTrade?.(side, item, amount);
  }

  // Buy and Sell without L1 and R1 (a pad that lacks one, a keyboard, the TV's remote):
  // Up from the first row stands on them, Left and Right choose, Down goes back into the list.
  const onTabs = (): boolean => tabButtons.includes(document.activeElement as HTMLButtonElement);
  const tabOf = (which: ShopSide): HTMLButtonElement => tabButtons[which === 'buy' ? 0 : 1];
  function up(repeat: boolean, shoulders: boolean): void {
    if (onTabs()) return;
    const first = !entries.length || keyOf(entries[0]) === selected[side];
    if (!first || shoulders) move(-1, repeat);
    else if (!repeat) tabOf(side).focus();
  }
  function across(by: 1 | -1, repeat: boolean): void {
    if (!onTabs()) { step(by, repeat); return; }
    setSide(by < 0 ? 'buy' : 'sell');
  }
  const intoList = (): void => list.focus({ preventScroll: true });

  el.addEventListener('pad-input', event => {
    const { input, repeat, keys } = (event as CustomEvent<PadInputDetail>).detail;
    switch (input) {
      case 'up': up(repeat, !keys && padHas('l1') && padHas('r1')); break;
      case 'down': if (onTabs()) intoList(); else move(1, repeat); break;
      case 'left': case 'l2': across(-1, repeat); break;
      case 'right': case 'r2': across(1, repeat); break;
      case 'l1': setSide('buy'); break;
      case 'r1': setSide('sell'); break;
      // The press that opened the shop must not also buy its first entry. On the tabs it goes into the list.
      case 'activate': if (onTabs()) intoList(); else if (!repeat && performance.now() - openedAt > 250) trade(); break;
      case 'back': opts.onClose?.(); break;
      default: return;
    }
    event.preventDefault();
  });
  // Holding Enter or Space on a button clicks it over and over: one press, one trade.
  el.addEventListener('keydown', event => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLButtonElement) event.preventDefault();
  });
  // A keyboard on the focused list works like the pad. A held Enter never trades twice.
  list.addEventListener('keydown', event => {
    const by = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
    if (event.key === 'ArrowUp') up(event.repeat, false);
    else if (event.key === 'ArrowDown') move(by, event.repeat);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') step(by, event.repeat);
    else if (event.key === 'Enter' || event.key === ' ') { if (!event.repeat) trade(); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  el.addEventListener('focusin', () => { if (shop) drawHints(); });
  tabs.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') across(event.key === 'ArrowLeft' ? -1 : 1, event.repeat);
    else if (event.key === 'ArrowDown') intoList();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  function reveal(): void {
    const row = list.querySelector<HTMLElement>('[aria-selected=true]');
    if (row) keepInView(list, row); else updateFade(list);
  }

  /** Draws what depends on the selection, the money and the pad; the rows stay. */
  function draw(): void {
    if (!shop) return;
    const name = padInput() ? opts.buttonName?.() ?? null : null;
    const amounts: [HTMLElement, string, string | null][] = [
      [money, 'Gold ', gold(shop.money).replace(' gold', '')],
      [capacity, 'Capacity ', opts.capacity?.() == null ? null : opts.capacity() + ' oz'],
    ];
    for (const [target, label, value] of amounts) {
      target.hidden = value === null;
      const strong = document.createElement('b');
      strong.textContent = value;
      target.replaceChildren(label, strong);
    }
    for (const badge of tabs.querySelectorAll('.gp-key')) badge.remove();
    if (name && padHas('l1')) tabs.prepend(keyBadge(name('l1')));
    if (name && padHas('r1')) tabs.append(keyBadge(name('r1')));
    for (const tab of tabButtons) tab.setAttribute('aria-pressed', String(tab.dataset.shopSide === side));

    const item = current();
    if (item) amount = Math.min(amount, most(item));
    for (const row of list.querySelectorAll<HTMLElement>('.gp-row')) {
      const isSelected = row.dataset.key === selected[side];
      row.setAttribute('aria-selected', String(isSelected));
      row.querySelector('.gp-stepper')?.remove();
      if (isSelected && item && !obstacle(item)) row.insertBefore(stepper(name), row.children[2]);
    }
    list.setAttribute('aria-label', side === 'buy' ? 'For sale' : 'Buys from you');

    summary.replaceChildren();
    confirm.hidden = !item;
    if (item) {
      const problem = obstacle(item);
      const label = make('span', problem ? 'gp-label gp-danger' : 'gp-label', summary);
      label.textContent = problem ?? 'Total for ' + amount;
      if (!problem && item.weight) make('span', 'gp-soft', summary).textContent = ounces(item.weight * amount);
      if (!problem) make('b', 'sum', summary).textContent = gold(priceOf(item) * amount);
      confirm.textContent = side === 'buy' ? 'Buy' : 'Sell';
      confirm.disabled = problem !== null;
    }
    drawHints();
  }
  /** On Buy and Sell themselves ✕ trades nothing: it goes into the list. */
  function drawHints(): void {
    const item = current();
    const press = onTabs() ? 'To the list' : item && !obstacle(item) ? side === 'buy' ? 'Buy' : 'Sell' : null;
    showHints(hints, padInput() ? opts.buttonName?.() ?? null : null, [...press ? [[['cross'], press]] as const : [], [['circle'], 'Back']]);
  }

  function stepper(name: PanelButtonName | null): HTMLElement {
    const box = make('span', 'gp-stepper');
    const button = (by: 1 | -1) => {
      const created = make('button', '', box) as HTMLButtonElement;
      created.type = 'button';
      created.tabIndex = -1;
      created.setAttribute('aria-label', by < 0 ? 'Less' : 'More');
      const trigger = by < 0 ? 'l2' : 'r2';
      // A pad without that trigger changes the amount with the D-pad's sides.
      if (name) created.append(keyBadge(padHas(trigger) ? name(trigger) : by < 0 ? '←' : '→')); else created.textContent = by < 0 ? '−' : '+';
      created.addEventListener('click', event => { event.stopPropagation(); step(by, false); });
    };
    button(-1);
    const value = document.createElement('output');
    value.textContent = String(amount);
    box.appendChild(value);
    button(1);
    return box;
  }

  function buildRow(item: ShopItem): HTMLElement {
    const row = make('div', 'gp-row row');
    row.setAttribute('role', 'option');
    row.dataset.key = keyOf(item);
    row.addEventListener('click', () => select(item));
    const picture = make('span', 'gp-item', row);
    const thumb = opts.renderThumb?.(item.clientId, item.subType) ?? null;
    if (thumb) picture.appendChild(thumb); else picture.textContent = `#${item.serverId}`;
    make('span', 'gp-label label', row).textContent = item.name.charAt(0).toUpperCase() + item.name.slice(1);
    if (side === 'sell') make('span', 'gp-soft owned', row).textContent = '×' + owned(item);
    if (item.weight) make('span', 'gp-soft weight', row).textContent = ounces(item.weight);
    make('span', 'price', row).textContent = gold(priceOf(item));
    return row;
  }

  /** Rebuilds the rows of the open tab, keeping the selected entry. */
  function fill(): void {
    if (!shop) return;
    const standing = onTabs();
    entries = shop.items.filter(item => priceOf(item) > 0);
    // What the player can sell comes first.
    if (side === 'sell') entries = [...entries.filter(owned), ...entries.filter(item => !owned(item))];
    const selling = side === 'sell' && current();
    if (selling && !owned(selling) && soldAt >= 0) {
      // The last one is sold: go on with the next thing there is to sell.
      const left = entries.filter(owned);
      if (left.length) { selected.sell = keyOf(left[Math.min(soldAt, left.length - 1)]); amount = 1; }
    }
    // The server tells what the player owns after it opened the shop: start on that.
    else if (selling && !owned(selling) && !picked) selected.sell = null;
    if (!current()) {
      selected[side] = entries.length ? keyOf(entries[0]) : null;
      amount = 1;
    }
    list.replaceChildren(...entries.map(buildRow));
    if (!entries.length) make('div', 'gp-empty', list).textContent = side === 'buy' ? 'Nothing for sale.' : 'Buys nothing.';
    const now = current();
    soldAt = side === 'sell' && now && owned(now) ? entries.indexOf(now) : -1;
    draw();
    reveal();
    // The server's news may come while the player stands on Buy or Sell: they stay there.
    if (standing) tabOf(side).focus(); else if (padUsed()) list.focus();
  }

  const stopPad = onPadChange(() => { if (shop) draw(); });
  return {
    el,
    update(next: OpenShop | null): void {
      const opening = shop === null && next !== null;
      shop = next;
      if (!next) {
        el.hidden = true;
        list.replaceChildren();
        stopDrag?.();
        stopDrag = null;
        return;
      }
      // A fresh window starts on Buy, or on Sell when the NPC only buys.
      if (opening) {
        openedAt = performance.now();
        side = next.items.some(item => item.buyPrice > 0) || !next.items.length ? 'buy' : 'sell';
        selected = { buy: null, sell: null };
        picked = false;
      }
      title.textContent = next.npcName;
      el.setAttribute('aria-label', next.npcName);
      el.hidden = false;
      stopDrag ??= makeDraggable(el, head, 'shop');
      fill();
    },
    refresh: draw,
    destroy(): void {
      stopPad();
      stopDrag?.();
      el.remove();
    },
  };
}
