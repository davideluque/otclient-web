// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buttonName } from '../lib/gamepad/buttonNames';
import type { OpenShop } from '../lib/shop';
import { createShopPane, type ShopPaneOptions } from '../lib/shopPane';
import { setMissingButtons, stepAmount, type PadInput } from '../lib/ui/gamePanel';

const root = document.documentElement;
const shop = (over: Partial<OpenShop> = {}): OpenShop => ({ npcName: 'Sam', owner: null, money: 100, goods: new Map([[2, 3], [4, 1]]), items: [
  { serverId: 1, clientId: 1, subType: 0, name: 'Rope', weight: 1800, buyPrice: 50, sellPrice: 0 },
  { serverId: 2, clientId: 2, subType: 0, name: 'Torch', weight: 500, buyPrice: 2, sellPrice: 1 },
  { serverId: 3, clientId: 3, subType: 0, name: 'Anvil', weight: 90000, buyPrice: 1, sellPrice: 9 },
  { serverId: 4, clientId: 4, subType: 0, name: 'Sword', weight: 3500, buyPrice: 0, sellPrice: 25 },
], ...over });

function open(over: Partial<OpenShop> = {}, opts: ShopPaneOptions = {}) {
  root.classList.add('pad-active', 'pad-input');
  const onTrade = vi.fn(), onClose = vi.fn();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const pane = createShopPane(document.body, { onTrade, onClose, buttonName: () => buttonName, capacity: () => 100, ...opts });
  pane.update(shop(over));
  clock.mockReturnValue(2000);
  const press = (input: PadInput, repeat = false) =>
    pane.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
  const text = (selector: string) => pane.el.querySelector<HTMLElement>(selector)?.textContent;
  const names = () => [...pane.el.querySelectorAll('.row .label')].map(l => l.textContent);
  const selected = () => text('.row[aria-selected=true] .label');
  return { pane, onTrade, onClose, press, text, names, selected, clock };
}
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); root.className = ''; setMissingButtons([]); });

describe('the shop with a controller', () => {
  it('selects the first entry and shows its amount, total, gold and capacity', () => {
    const t = open();
    expect(t.selected()).toBe('Rope');
    expect(t.text('.money')).toBe('Gold 100');
    expect(t.text('.capacity')).toBe('Capacity 100 oz');
    t.press('r2');
    expect(t.text('output')).toBe('2');
    expect(t.text('.total')).toContain('Total for 236.0 oz100 gold');
  });

  it('L2 and R2 stand on the selected row only, never again in the hint line', () => {
    const t = open();
    const l2 = buttonName('l2');
    expect([...t.pane.el.querySelectorAll('.gp-key')].filter(k => k.textContent === l2)).toHaveLength(1);
    expect(t.text('.row[aria-selected=true] .gp-stepper')).toContain(l2);
    expect(t.text('.gp-hints')).toBe(buttonName('circle') + 'Back' + buttonName('cross') + 'Buy');
  });

  it('triggers and D-pad sides change the amount within what the gold buys', () => {
    const t = open();
    t.press('down'); // Torch at 2 gold: 100 gold buys 50, 100 oz carry 20
    t.press('l2');
    expect(t.text('output')).toBe('20');
    t.press('r2');
    expect(t.text('output')).toBe('1');
    t.press('right');
    t.press('activate');
    expect(t.onTrade).toHaveBeenCalledWith('buy', expect.objectContaining({ name: 'Torch' }), 2);
  });

  it('shoulders switch the tab, and the selection of each stays', () => {
    const t = open();
    t.press('down');
    t.press('r1');
    expect(t.names()).toEqual(['Torch', 'Sword', 'Anvil']); // what the player has comes first
    expect(t.text('.gp-hints')).toContain('Sell');
    t.press('l1');
    expect(t.selected()).toBe('Torch');
  });

  it('an amount chosen for buying never becomes one for selling', () => {
    const t = open();
    t.press('r1'); // both tabs have a selection now
    t.press('l1');
    t.press('down'); t.press('r2'); t.press('r2');
    t.press('r1');
    expect(t.selected()).toBe('Torch');
    expect(t.text('output')).toBe('1');
  });

  it('says why something cannot be bought and does not try', () => {
    const t = open();
    t.press('down'); t.press('down');
    expect(t.selected()).toBe('Anvil');
    expect(t.text('.total')).toContain('Too heavy');
    t.press('activate');
    t.pane.update(shop({ money: 0 }));
    expect(t.text('.total')).toContain('Not enough gold');
    expect(t.onTrade).not.toHaveBeenCalled();
  });

  it('goes on with the next thing to sell once the last one is sold', () => {
    const t = open();
    t.press('r1');
    t.press('l2');
    t.press('activate');
    expect(t.onTrade).toHaveBeenCalledWith('sell', expect.objectContaining({ name: 'Torch' }), 3);
    t.pane.update(shop({ goods: new Map([[4, 1]]) }));
    expect(t.selected()).toBe('Sword');
    t.pane.update(shop({ goods: new Map() }));
    expect(t.text('.total')).toContain('You have none');
  });

  it('starts on the first thing the player owns, also when the server tells that later', () => {
    const items = shop().items.map(item => ({ ...item, buyPrice: 0 })); // Only buys: opens on Sell.
    const t = open({ items, goods: new Map() });
    expect(t.selected()).toBe('Torch');
    t.pane.update(shop({ items, goods: new Map([[4, 1]]) }));
    expect(t.selected()).toBe('Sword');
  });

  it('stays on the entry the player went to, owned or not', () => {
    const items = shop().items.map(item => ({ ...item, buyPrice: 0 }));
    const t = open({ items, goods: new Map() });
    t.press('down');
    expect(t.selected()).toBe('Anvil');
    t.pane.update(shop({ items, goods: new Map([[4, 1]]) }));
    expect(t.selected()).toBe('Anvil');
  });

  it('keeps the selection and amount when the server sends new numbers', () => {
    const t = open();
    t.press('down'); t.press('r2'); t.press('r2');
    t.pane.update(shop({ money: 94 }));
    expect(t.selected()).toBe('Torch');
    expect(t.text('output')).toBe('3');
    expect(document.activeElement).toBe(t.pane.el.querySelector('[role=listbox]'));
  });

  it('the press that opened the shop does not buy, and neither does a held one', () => {
    const t = open();
    t.clock.mockReturnValue(1100);
    t.press('activate');
    t.clock.mockReturnValue(2000);
    t.press('activate', true);
    expect(t.onTrade).not.toHaveBeenCalled();
  });

  it('circle closes it', () => {
    const t = open();
    t.press('back');
    expect(t.onClose).toHaveBeenCalledTimes(1);
  });

  it('starts on Sell when the NPC only buys', () => {
    const t = open({ items: [shop().items[3]] });
    expect(t.pane.el.querySelector('[data-shop-side=sell]')?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the shop with touch or a mouse', () => {
  it('keeps the prices and owned counts when the amount buttons move to another row', () => {
    const pane = createShopPane();
    pane.update(shop());
    pane.el.querySelector<HTMLElement>('[data-shop-side=sell]')!.click();
    const rows = [...pane.el.querySelectorAll<HTMLElement>('.row')];
    for (const row of rows) {
      row.click();
      expect(rows.map(item => item.querySelector('.price')?.textContent)).toEqual(['1 gold', '25 gold', '9 gold']);
      expect(rows.map(item => item.querySelector('.owned')?.textContent)).toEqual(['×3', '×1', '×0']);
      expect(row.querySelector('.gp-stepper') !== null).toBe(row !== rows[2]);
    }
    pane.destroy();
  });

  it('shows no button names and leaves focus alone', () => {
    root.className = 'pad-active'; // ?gamepad=1 alone, no pad touched
    const pane = createShopPane(document.body, { buttonName: () => buttonName });
    pane.update(shop());
    expect(pane.el.querySelector('.gp-key')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    pane.destroy();
  });
});

describe('the shop with a controller that lacks buttons (#781)', () => {
  const tab = (t: ReturnType<typeof open>, side: string) => t.pane.el.querySelector<HTMLButtonElement>('[data-shop-side=' + side + ']')!;

  it('reaches Buy and Sell with Up from the first row when L1 or R1 is missing, and names only the one it has', () => {
    setMissingButtons(['r1']);
    const t = open();
    expect(t.text('.gp-tabs')).toBe(buttonName('l1') + 'BuySell');
    t.press('down'); t.press('up');
    expect(document.activeElement).not.toBe(tab(t, 'buy'));
    t.press('up');
    expect(document.activeElement).toBe(tab(t, 'buy'));
    t.press('right');
    expect(document.activeElement).toBe(tab(t, 'sell'));
    expect(tab(t, 'sell').getAttribute('aria-pressed')).toBe('true');
    expect(t.text('.gp-hints')).toBe(buttonName('circle') + 'Back' + buttonName('cross') + 'To the list');
    t.press('activate'); // On the tabs ✕ goes into the list: it never trades from there.
    expect(t.onTrade).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(t.pane.el.querySelector('.gp-list'));
    expect(t.text('.gp-hints')).toBe(buttonName('circle') + 'Back' + buttonName('cross') + 'Sell');
    expect(t.selected()).toBe('Torch');
    t.press('up'); t.press('left'); t.press('down');
    expect(tab(t, 'buy').getAttribute('aria-pressed')).toBe('true');
    expect(t.selected()).toBe('Rope');
    t.press('activate');
    expect(t.onTrade).toHaveBeenCalledWith('buy', expect.objectContaining({ name: 'Rope' }), 1);
  });

  it('lets the TV remote reach Buy and Sell: its arrows come as pad input without shoulder buttons', () => {
    const t = open();
    const arrow = (input: PadInput) =>
      t.pane.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false, keys: true } }));
    arrow('up');
    expect(document.activeElement).toBe(tab(t, 'buy'));
    arrow('right');
    expect(tab(t, 'sell').getAttribute('aria-pressed')).toBe('true');
  });

  it('stays on Buy and Sell when the server sends new numbers: the next press must not trade', () => {
    setMissingButtons(['l1', 'r1']);
    const t = open();
    t.press('up'); t.press('right');
    t.pane.update(shop({ money: 90 }));
    expect(document.activeElement).toBe(tab(t, 'sell'));
    t.press('activate');
    expect(t.onTrade).not.toHaveBeenCalled();
    t.press('up'); t.pane.update(shop({ money: 80 })); t.press('left');
    expect(tab(t, 'buy').getAttribute('aria-pressed')).toBe('true');
  });

  it('with only L1, pressing it on Sell stands on Buy', () => {
    setMissingButtons(['r1']);
    const t = open();
    t.press('up'); t.press('right'); t.press('l1');
    expect(tab(t, 'buy').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(tab(t, 'buy'));
  });

  it('with both shoulder buttons Up from the first row still goes round to the last', () => {
    const t = open();
    t.press('up');
    expect(t.selected()).toBe('Anvil');
    expect(document.activeElement).not.toBe(tab(t, 'buy'));
  });

  it('shows arrows on the amount when L2 and R2 are missing: the D-pad sides change it', () => {
    setMissingButtons(['l2', 'r2']);
    const t = open();
    expect(t.text('.row[aria-selected=true] .gp-stepper')).toBe('←1→');
    t.press('right');
    expect(t.text('output')).toBe('2');
  });
});

describe('the shop from a keyboard', () => {
  it('goes up from the first row to Buy and Sell, as a TV remote has to', () => {
    const pane = createShopPane(document.body, {});
    pane.update(shop());
    const list = pane.el.querySelector<HTMLElement>('.gp-list')!;
    const key = (target: HTMLElement, name: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    list.focus();
    key(list, 'ArrowUp');
    const buy = pane.el.querySelector<HTMLButtonElement>('[data-shop-side=buy]')!, sell = pane.el.querySelector<HTMLButtonElement>('[data-shop-side=sell]')!;
    expect(document.activeElement).toBe(buy);
    key(buy, 'ArrowRight');
    expect(document.activeElement).toBe(sell);
    expect(sell.getAttribute('aria-pressed')).toBe('true');
    key(sell, 'ArrowDown');
    expect(document.activeElement).toBe(list);
    pane.destroy();
  });


  it('keeps focus on the tabs, and a held Enter on the button trades once', () => {
    const onTrade = vi.fn();
    const pane = createShopPane(document.body, { onTrade });
    pane.update(shop());
    const sell = pane.el.querySelector<HTMLButtonElement>('[data-shop-side=sell]')!;
    sell.focus();
    sell.click();
    expect(document.activeElement).toBe(sell);
    expect(sell.tabIndex).toBe(0);
    const confirm = pane.el.querySelector<HTMLButtonElement>('.confirm')!;
    confirm.focus();
    confirm.click();
    pane.update(shop({ money: 101 }));
    expect(document.activeElement).toBe(confirm);
    expect(confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }))).toBe(false);
    expect(onTrade).toHaveBeenCalledTimes(1);
    pane.destroy();
  });
});

describe('stepAmount', () => {
  it('wraps on a new press, stops at the ends and speeds up while held', () => {
    expect(stepAmount(1, -1, 40, 0)).toBe(40);
    expect(stepAmount(40, 1, 40, 0)).toBe(1);
    expect(stepAmount(1, -1, 40, 3)).toBe(1);
    expect(stepAmount(5, 1, 40, 10)).toBe(10);
    expect(stepAmount(38, 1, 40, 25)).toBe(40);
  });
});
