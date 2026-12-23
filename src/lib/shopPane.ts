/**
 * NPC shop window — a single draggable window listing what the focused
 * npc sells and buys, with Buy/Sell tabs. Self-contained component
 * (joystick.ts pattern): factory, injected styles, explicit handle.
 *
 * Rendering only: the pane never talks to the wire. The shop binding
 * feeds it OpenShop state and receives taps back through callbacks.
 */

import type { ShopItem } from './net/common/types';
import type { OpenShop } from './shop';
import { makeDraggable } from './draggable';

export type ShopSide = 'buy' | 'sell';

export interface ShopPaneOptions {
  /** Item graphic for a row (canvas scaled to fit); null → #id text. */
  renderThumb?: (clientItemId: number, subType: number) => HTMLCanvasElement | null;
  /** Player tapped an entry on the given side (row is tappable only when the side's price > 0). */
  onItemTap?: (side: ShopSide, item: ShopItem, ownedCount: number) => void;
  /** Player tapped ✕. */
  onClose?: () => void;
  /**
   * The controller legend, named for the pad in use, or null without one.
   * It comes from the lazily loaded controller, so this pane never imports gamepad code.
   */
  padLegend?: () => string | null;
}

export interface ShopPaneHandle {
  readonly el: HTMLElement;
  update(shop: OpenShop | null): void;
  /** Controller focus back on the last chosen entry (after its amount sheet closes). */
  refocus(): void;
  destroy(): void;
}

/**
 * A controller is the input in use (#717 `pad-input`), so it drives focus.
 * `pad-active` alone (controller support loaded, e.g. ?gamepad=1 with no pad
 * touched) leaves touch and mouse focus alone.
 */
export function padInput(): boolean {
  return document.documentElement.classList.contains('pad-input');
}
const padActive = padInput;

/** A held Enter or Space repeats keydown; only the first press may act. */
export function isRepeatedActivation(e: KeyboardEvent): boolean {
  return e.repeat && (e.key === 'Enter' || e.key === ' ');
}



const STYLE_ID = 'shop-pane-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .shop-pane {
      position: fixed;
      top: max(18%, var(--game-inset-top));
      left: calc(50% + (var(--game-inset-left) - var(--game-inset-right)) / 2);
      transform: translateX(-50%);
      z-index: 32; width: min(320px, calc(100vw - var(--game-inset-left) - var(--game-inset-right) - 24px));
      max-height: calc(100% - max(18%, var(--game-inset-top)) - var(--game-inset-bottom)); overflow: auto;
      background: rgba(22,22,22,0.95); border: 1px solid #9a9a9a;
      border-radius: 10px; padding: 8px;
      font-family: system-ui, sans-serif; user-select: none;
    }
    .shop-pane .head {
      display: flex; align-items: center;
      color: #e0e0e0; font-size: 0.8rem; padding-bottom: 6px;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .shop-pane .head > * + * { margin-left: 6px; }
    .shop-pane .head .name {
      flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .shop-pane .head .money { color: #ffd76a; white-space: nowrap; }
    .shop-pane .head button {
      background: rgba(0,0,0,0.45); border: 1px solid #3a3a55;
      border-radius: 6px; color: #e0e0e0; font-size: 0.75rem;
      width: 26px; height: 26px; padding: 0; cursor: pointer;
    }
    .shop-pane .tabs { display: flex; padding-bottom: 6px; }
    .shop-pane .tabs > * + * { margin-left: 4px; }
    .shop-pane .tabs button {
      flex: 1; background: rgba(0,0,0,0.45); border: 1px solid #3a3a55;
      border-radius: 6px; color: #e0e0e0; font-size: 0.75rem;
      height: 28px; padding: 0; cursor: pointer;
    }
    .shop-pane .tabs button.active { border-color: #ffd76a; color: #ffd76a; }
    .shop-pane .rows { max-height: 45vh; overflow-y: auto; display: flex; flex-direction: column; }
    .shop-pane .rows > * + * { margin-top: 4px; }
    .shop-pane .row {
      display: flex; align-items: center; width: 100%;
      background: rgba(0,0,0,0.45); border: 1px solid #9a9a9a;
      border-radius: 6px; color: #e0e0e0; font-size: 0.75rem;
      padding: 4px 8px; cursor: pointer; text-align: left;
    }
    .shop-pane .row > * + * { margin-left: 8px; }
    .shop-pane .row .thumb {
      width: 32px; height: 32px; flex: none; position: relative;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.6rem;
    }
    .shop-pane .row .label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .shop-pane .row .owned { color: #9ad19a; white-space: nowrap; }
    .shop-pane .row .price { color: #ffd76a; white-space: nowrap; }
    .shop-pane .empty { color: #9a9a9a; font-size: 0.75rem; text-align: center; padding: 10px 0; }
    .shop-pane .pad-legend { display: none; color: #c8c2ad; font-size: 0.75rem; text-align: center; margin: 6px 0 0; }
    .pad-input .shop-pane .pad-legend:not([hidden]) { display: block; }
    .tv-layout .shop-pane { width: min(520px, calc(100vw - var(--game-inset-left) - var(--game-inset-right) - 24px)); }
    .tv-layout .shop-pane .head, .tv-layout .shop-pane .tabs button, .tv-layout .shop-pane .row,
    .tv-layout .shop-pane .pad-legend { font-size: 1.05rem; }
    .tv-layout .shop-pane .tabs button { height: 40px; }
  `;
  document.head.appendChild(style);
}

export function createShopPane(
  parent: HTMLElement = document.body,
  opts: ShopPaneOptions = {},
): ShopPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'shop-pane';
  el.style.display = 'none';
  parent.appendChild(el);

  let side: ShopSide = 'buy';
  let shop: OpenShop | null = null;
  let stopDrag: (() => void) | null = null;

  const head = document.createElement('div');
  head.className = 'head';
  const name = document.createElement('span');
  name.className = 'name';
  const money = document.createElement('span');
  money.className = 'money';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Close shop');
  close.addEventListener('click', () => opts.onClose?.());
  head.append(name, money, close);

  const tabs = document.createElement('div');
  tabs.className = 'tabs';
  const tabButtons = (['buy', 'sell'] as const).map((tabSide) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = tabSide === 'buy' ? 'Buy' : 'Sell';
    tab.dataset.shopSide = tabSide;
    tab.addEventListener('click', () => {
      side = tabSide;
      render();
      if (padActive()) focusFirst();
    });
    tabs.appendChild(tab);
    return { tab, tabSide };
  });

  const rows = document.createElement('div');
  rows.className = 'rows';
  const legend = document.createElement('p');
  legend.className = 'pad-legend';
  const showLegend = (): void => {
    const text = opts.padLegend?.() ?? null;
    legend.textContent = text ?? '';
    legend.hidden = !text;
  };
  showLegend();
  el.append(head, tabs, rows, legend);
  /** The entry last chosen, so focus survives re-renders and the amount sheet. */
  let chosen: string | null = null;
  const rowKey = (item: ShopItem) => side + ':' + item.serverId + ':' + item.subType;
  const rowFor = (key: string | null) => key === null ? null
    : rows.querySelector<HTMLButtonElement>('.row[data-key="' + key + '"]');
  function focusFirst(): void {
    (rows.querySelector<HTMLButtonElement>('.row') ?? tabButtons.find(t => t.tabSide === side)?.tab)?.focus();
  }

  const renderRow = (item: ShopItem): HTMLElement => {
    const owned = shop?.goods.get(item.serverId) ?? 0;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'row';
    row.dataset.key = rowKey(item);
    row.addEventListener('keydown', (e) => { if (isRepeatedActivation(e)) e.preventDefault(); });
    row.addEventListener('click', () => {
      chosen = rowKey(item);
      opts.onItemTap?.(side, item, owned);
    });

    const thumbBox = document.createElement('span');
    thumbBox.className = 'thumb';
    const thumb = opts.renderThumb?.(item.clientId, item.subType) ?? null;
    if (thumb) {
      thumb.style.cssText = 'position:absolute;top: 0; right: 0; bottom: 0; left: 0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;';
      thumbBox.appendChild(thumb);
    } else {
      thumbBox.textContent = `#${item.serverId}`;
    }
    row.appendChild(thumbBox);

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = item.name;
    row.appendChild(label);

    if (side === 'sell') {
      const ownedEl = document.createElement('span');
      ownedEl.className = 'owned';
      ownedEl.textContent = `×${owned}`;
      row.appendChild(ownedEl);
    }

    const price = document.createElement('span');
    price.className = 'price';
    price.textContent = `${side === 'buy' ? item.buyPrice : item.sellPrice} gp`;
    row.appendChild(price);

    return row;
  };

  const render = (): void => {
    if (!shop) {
      el.style.display = 'none';
      rows.replaceChildren();
      stopDrag?.();
      stopDrag = null;
      return;
    }
    el.style.display = '';
    showLegend(); // the pad family may have changed

    name.textContent = shop.npcName;
    money.textContent = `${shop.money} gp`;
    stopDrag ??= makeDraggable(el, head);
    for (const { tab, tabSide } of tabButtons) {
      tab.classList.toggle('active', side === tabSide);
      tab.setAttribute('aria-pressed', String(side === tabSide));
    }
    // Re-rendering replaces the rows: keep a controller's focus on the same entry.
    const active = document.activeElement;
    const focusedKey = active instanceof HTMLElement && rows.contains(active) ? active.dataset.key ?? null : null;
    rows.replaceChildren();
    const entries = shop.items.filter((i) => (side === 'buy' ? i.buyPrice > 0 : i.sellPrice > 0));
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = side === 'buy' ? 'Nothing for sale.' : 'Buys nothing.';
      rows.appendChild(empty);
    } else {
      for (const item of entries) rows.appendChild(renderRow(item));
    }
    if (focusedKey !== null) (rowFor(focusedKey) ?? rows.querySelector<HTMLButtonElement>('.row'))?.focus();
  };

  return {
    el,
    update(next: OpenShop | null): void {
      const opening = shop === null && next !== null;
      if (next === null) { side = 'buy'; chosen = null; } // fresh window starts on Buy
      shop = next;
      render();
      // Trade opens the window with the first entry focused.
      if (opening && padActive()) focusFirst();
    },
    refocus(): void {
      if (!shop || !padActive()) return;
      const row = rowFor(chosen);
      if (row) row.focus(); else focusFirst();
    },
    destroy(): void {
      stopDrag?.();
      el.remove();
    },
  };
}
