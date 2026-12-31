// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBattleList, healthColor } from '../lib/battleList';
import { bindBattleList } from '../lib/jamera/battleBinding';
import { keepInView } from '../lib/ui/gamePanel';
import * as screenLayout from '../lib/screenLayout';
import { createInventoryPane } from '../lib/inventoryPane';
import { createContainerPane } from '../lib/containerPane';
import { openCreatureMenu, type TileMenuHost } from '../lib/jamera/tileMenu';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameWorld } from '../lib/GameWorld';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

afterEach(() => document.body.replaceChildren());

describe('createBattleList', () => {
  it('renders entries with health bars, highlights the target, reports taps', () => {
    const onSelect = vi.fn();
    const list = createBattleList({ onSelect });
    list.setEntries([
      { id: 7, name: 'Rat', healthPercent: 100, targeted: false, followed: true },
      { id: 9, name: 'Rotworm', healthPercent: 15, targeted: true },
    ]);
    const entries = [...document.querySelectorAll('.battle-list .entry')];
    expect(entries).toHaveLength(2);
    expect(list.el.querySelector('.battle-title')?.textContent).toBe('Battle · 2');
    expect(entries[1].classList.contains('targeted')).toBe(true);
    expect([...entries].map(entry => entry.classList.contains('followed'))).toEqual([true, false]);
    (entries[0] as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledWith(7, expect.anything());
    list.destroy();
  });

  it('says for a controller how many creatures do not fit, also those beyond the longest list', () => {
    const list = createBattleList({onSelect: vi.fn()});
    const entries = list.el.querySelector<HTMLElement>('.entries')!, more = list.el.querySelector<HTMLElement>('.more')!;
    // Rows of 30, the third one taller.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { const i = [...entries.children].indexOf(this); return i * 30 + (i > 2 ? 20 : 0); });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return entries.children[2] === this ? 50 : 30; });
    Object.defineProperty(entries, 'clientHeight', {value: 145, configurable: true});
    const rats = (n: number) => Array.from({length: n}, (_, id) => ({id: id + 1, name: 'Rat', healthPercent: 100, targeted: false}));
    list.setEntries(rats(10));
    expect(more.hidden).toBe(true); // A mouse or finger scrolls.
    document.documentElement.classList.add('pad-input');
    try {
      list.setEntries(rats(10), 30);
      expect([more.hidden, more.textContent]).toEqual([false, '+26']);
      list.setEntries(rats(4));
      expect(more.hidden).toBe(true);
    } finally { document.documentElement.classList.remove('pad-input'); vi.restoreAllMocks(); }
    list.destroy();
  });

  it('counts the row given up for More, and gives it back as soon as everyone fits', () => {
    vi.spyOn(screenLayout, 'isFinger').mockReturnValue(true);
    onPhone('4', '200px');
    const list = createBattleList({onSelect: vi.fn()});
    const entries = list.el.querySelector<HTMLElement>('.entries')!, rest = list.el.querySelector<HTMLButtonElement>('button.rest')!;
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return [...entries.children].indexOf(this) * 44; });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.style.display === 'none' ? 0 : 44; });
    const lost = () => Number(list.el.style.getPropertyValue('--rows-lost'));
    Object.defineProperty(entries, 'clientHeight', {get: () => (Number(getComputedStyle(document.documentElement).getPropertyValue('--rows')) - lost()) * 44});
    const rats = (n: number) => Array.from({length: n}, (_, id) => ({id: id + 1, name: 'Rat', healthPercent: 100, targeted: false}));
    try {
      expect(rest.hidden).toBe(true);
      list.setEntries(rats(12));
      expect([rest.hidden, rest.disabled, rest.textContent, lost()]).toEqual([false, false, '9 more ›', 1]);
      list.setEntries(rats(4));
      expect([rest.hidden, lost()]).toEqual([true, 0]);
      list.setEntries(rats(5));
      expect(rest.textContent).toBe('2 more ›');
      // The chat opens and leaves room for three: the number follows without waiting for the next refresh.
      onPhone('3', '150px');
      entries.dispatchEvent(new Event('scroll'));
      expect(rest.textContent).toBe('3 more ›');
      list.setEntries(rats(25), 30);
      expect(rest.textContent).toBe('28 more ›');
      list.setInParty(true);
      expect([rest.textContent, lost()]).toEqual(['29 more ›', 2]);
      list.setEntries([]);
      expect(rest.hidden).toBe(true);
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); list.destroy(); }
  });

  /** What the style sheets of a phone say (ui/phone.css). */
  const onPhone = (rows: string, maxHeight: string) => vi.stubGlobal('getComputedStyle', () => ({
    maxHeight, fontSize: '12px', getPropertyValue: (name: string) => name === '--rows' ? rows : name === '--whole-rows' ? '1' : '' }));

  it('needs a fresh press after opening or turning, and only the cross folds the same rows back', () => {
    vi.spyOn(screenLayout, 'isFinger').mockReturnValue(true);
    onPhone('2', '120px');
    const onSelect = vi.fn(), onClose = vi.fn(), onContext = vi.fn(() => true);
    const list = createBattleList({onSelect, onClose, onContext});
    const rest = list.el.querySelector<HTMLButtonElement>('.rest')!, close = list.el.querySelector<HTMLButtonElement>('.drag-handle button')!;
    const finger = (el: Element, type: string) => el.dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 1, bubbles: true}));
    const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', {detail: 1, bubbles: true}));
    try {
      list.setEntries([7, 8, 9].map(id => ({id, name: 'Rat', healthPercent: 100, targeted: false})));
      const row = list.el.querySelector('.entry')!;
      finger(rest, 'pointerdown');
      expect(list.whole).toBe(false);
      finger(rest, 'pointerup');
      click(rest);
      expect(list.whole).toBe(true);
      expect(rest.hidden).toBe(true);
      click(row);
      click(close);
      row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true}));
      finger(row, 'pointerdown');
      window.dispatchEvent(new Event('resize'));
      finger(row, 'pointerup');
      click(row);
      expect(onSelect).not.toHaveBeenCalled();
      expect(onContext).not.toHaveBeenCalled();
      finger(row, 'pointerdown');
      finger(row, 'pointerup');
      click(row);
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(7, expect.objectContaining({by: 'finger'}));
      expect(list.whole).toBe(true);
      close.click();
      expect(list.whole).toBe(false);
      expect(onClose).not.toHaveBeenCalled();
      expect(list.el.querySelector('.entry')).toBe(row);
      rest.click();
      expect(list.whole).toBe(true);
      list.setEntries([]);
      expect(list.whole).toBe(false);
    } finally { list.destroy(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });

  it('shares the inventory place and folds back when a bag opens', () => {
    vi.spyOn(screenLayout, 'isFinger').mockReturnValue(true);
    const inventory = createInventoryPane(document.body, {onClose: () => inventory.setVisible(false)});
    const bags = createContainerPane();
    const list = createBattleList({onSelect: vi.fn()});
    const rest = list.el.querySelector<HTMLButtonElement>('.rest')!;
    try {
      onPhone('2', '120px');
      list.setEntries([7, 8, 9].map(id => ({id, name: 'Rat', healthPercent: 100, targeted: false})));
      inventory.setVisible(true);
      rest.click();
      expect(inventory.el.style.display).toBe('none');
      expect(list.whole).toBe(true);
      inventory.setVisible(true);
      expect(list.whole).toBe(false);
      rest.click();
      const bag = {id: 1, name: 'Bag', itemId: 1, capacity: 1, hasParent: false, items: []};
      bags.update([bag]);
      expect(list.whole).toBe(false);
      rest.click();
      bags.update([bag]);
      expect(list.whole).toBe(true);
      bags.update([{...bag, hasParent: true}]);
      expect(list.whole).toBe(false);
    } finally { list.destroy(); bags.destroy(); inventory.destroy(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });

  it('on a phone has fewer rows while the buttons of a party stand above them', () => {
    const list = createBattleList({onSelect: vi.fn()});
    const lost = () => list.el.style.getPropertyValue('--rows-lost');
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.style.display === 'none' ? 0 : 30; });
    try {
      list.setInParty(true);
      expect(lost()).toBe(''); // A TV and a computer have no number of rows.
      list.setInParty(false);
      onPhone('3', '173px');
      list.setInParty(true);
      expect(lost()).toBe('1');
      list.setSharedExpLabel('Enable shared experience');
      expect(lost()).toBe('1');
      onPhone('3', '130px'); // Turned: the next refresh finds the new room.
      list.setEntries([{id: 1, name: 'Rat', healthPercent: 100, targeted: false}]);
      expect(lost()).toBe('2');
      const tight = () => list.el.classList.contains('tight');
      expect(tight()).toBe(false);
      onPhone('1', '110px'); // One row and one button: the switch for shared experience steps aside.
      list.setEntries([{id: 1, name: 'Rat', healthPercent: 100, targeted: false}]);
      expect([tight(), lost()]).toEqual([true, '']);
      list.setSharedExpLabel(null);
      expect(tight()).toBe(false);
      list.setInParty(false);
      onPhone('3', '173px');
      list.setEntries([{id: 1, name: 'Rat', healthPercent: 100, targeted: false}]);
      expect(lost()).toBe('');
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); list.destroy(); }
  });

  it('on a phone stops at whole rows, for the mark of a controller and for a finger', () => {
    vi.useFakeTimers();
    const list = createBattleList({onSelect: vi.fn()});
    const entries = list.el.querySelector<HTMLElement>('.entries')!;
    const box = (top: number, height: number) => ({top, height, bottom: top + height} as DOMRect);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
    try {
      list.setEntries(Array.from({length: 8}, (_, id) => ({id: id + 1, name: 'Rat', healthPercent: 100, targeted: false})));
      entries.getBoundingClientRect = () => box(0, 88);
      const row = entries.children[1] as HTMLElement;
      row.getBoundingClientRect = () => box(44 - entries.scrollTop, 44);
      keepInView(entries, row);
      expect(entries.scrollTop).toBe(22); // Elsewhere in the middle, between two halves.
      onPhone('2', 'none');
      keepInView(entries, row);
      expect(entries.scrollTop).toBe(44);
      // The same row grows around its centre while pressed. It must still snap to 44.
      row.getBoundingClientRect = () => box(43 - entries.scrollTop, 46);
      keepInView(entries, row);
      expect(entries.scrollTop).toBe(44);

      const finger = [{identifier: 1}];
      row.dispatchEvent(Object.assign(new Event('touchstart', {bubbles: true}), {changedTouches: finger, touches: finger}));
      entries.scrollTop = 100;
      entries.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(1000);
      expect(entries.scrollTop).toBe(100); // Never under a finger.
      row.dispatchEvent(Object.assign(new Event('touchend', {bubbles: true}), {changedTouches: finger, touches: []}));
      vi.advanceTimersByTime(1000);
      expect(entries.scrollTop).toBe(88);
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); list.destroy(); vi.useRealTimers(); }
  });

  it('brings the target back into view for a controller when the creatures change places', () => {
    const list = createBattleList({onSelect: vi.fn()});
    const entriesEl = list.el.querySelector<HTMLElement>('.entries')!;
    const box = (top: number, height: number) => ({top, height, bottom: top + height} as DOMRect);
    entriesEl.getBoundingClientRect = () => box(0,100);
    const rat = {id:7, name:'Rat', healthPercent:100, targeted:true};
    list.setEntries([rat]);
    const row = list.el.querySelector<HTMLElement>('[data-id="7"]')!;
    const sorted = (top: number) => { row.getBoundingClientRect = () => box(top,30); entriesEl.scrollTop = 0; list.setEntries([rat]); return entriesEl.scrollTop; };
    expect(sorted(200)).toBe(0); // A mouse or finger scrolls the list itself.
    document.documentElement.classList.add('pad-input');
    try {
      expect(sorted(50)).toBe(0);
      expect(sorted(200)).toBe(165);
      expect(sorted(68)).toBe(0); // The last row of a list that ends here is not faded.
      Object.defineProperties(entriesEl, {clientHeight: {value:100}, scrollHeight: {value:300}});
      entriesEl.style.fontSize = '16px';
      expect(sorted(50)).toBe(0);
      expect(sorted(68)).toBe(33);
    } finally { document.documentElement.classList.remove('pad-input'); list.destroy(); }
  });

  it('keeps the pressed row and its child when health, markers, and sorting refresh', () => {
    const onSelect = vi.fn();
    const list = createBattleList({onSelect});
    const rat = {id:7, name:'Rat', healthPercent:100, targeted:false};
    const wolf = {id:9, name:'Wolf', healthPercent:100, targeted:false};
    list.setEntries([rat, wolf]);
    const button = list.el.querySelector<HTMLButtonElement>('[data-id="7"]')!;
    const name = button.querySelector('.name');
    list.setEntries([wolf, {...rat, healthPercent:40, targeted:true, skull:'Red'}]);
    expect(list.el.querySelectorAll('.entry')[1]).toBe(button);
    expect(button.querySelector('.name')).toBe(name);
    expect(button.querySelector<HTMLElement>('.fill')?.style.width).toBe('40%');
    expect(button.querySelector('.markers')?.textContent).toContain('Red');
    expect(button.classList.contains('targeted')).toBe(true);
    list.setEntries([rat]);
    expect(button.querySelector('.markers')?.textContent ?? '').toBe('');
    button.click();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(7, expect.anything());
    list.setEntries([]);
    expect(button.isConnected).toBe(false);
    button.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(list.el.querySelector('.empty')?.textContent).toBe('No creatures');
    list.destroy();
  });

  it('selects the creature pressed, not the row that moves under the pointer (#624)', () => {
    const onSelect = vi.fn();
    const list = createBattleList({onSelect});
    const rat = {id:7, name:'Rat', healthPercent:100, targeted:false};
    const wolf = {id:9, name:'Wolf', healthPercent:100, targeted:false};
    const rowFor = (id: number) => list.el.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)!;
    const press = (id: number) => rowFor(id).dispatchEvent(new Event('pointerdown', {bubbles: true}));
    const release = (target: Element) => target.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));

    list.setEntries([rat, wolf]);
    press(7);
    list.setEntries([wolf, rat]);
    release(rowFor(9));
    expect(onSelect).toHaveBeenLastCalledWith(7, expect.anything());

    press(9);
    list.setEntries([rat, wolf]);
    release(rowFor(7));
    expect(onSelect).toHaveBeenLastCalledWith(9, expect.anything());
    expect(onSelect).toHaveBeenCalledTimes(2);

    press(7);
    list.setEntries([wolf]);
    release(rowFor(9));
    expect(onSelect).toHaveBeenCalledTimes(2);

    // A later keyboard activation has no stale press to override it.
    rowFor(9).click();
    expect(onSelect).toHaveBeenLastCalledWith(9, expect.anything());
    list.destroy();
  });

  it('a drag that leaves the pressed row selects nothing', () => {
    const onSelect = vi.fn();
    const list = createBattleList({onSelect});
    list.setEntries([
      {id:7, name:'Rat', healthPercent:100, targeted:false},
      {id:9, name:'Wolf', healthPercent:100, targeted:false},
    ]);
    const rowFor = (id: number) => list.el.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)!;
    const at = (type: string, id: number, clientY: number, detail = 0) =>
      rowFor(id).dispatchEvent(new MouseEvent(type, {bubbles: true, clientX: 20, clientY, detail}));

    at('pointerdown', 7, 10);
    at('click', 9, 40, 1);
    expect(onSelect).not.toHaveBeenCalled();

    // Small finger jitter is still a tap on the pressed creature.
    at('pointerdown', 7, 10);
    at('click', 7, 14, 1);
    expect(onSelect).toHaveBeenLastCalledWith(7, expect.anything());
    list.destroy();
  });

  describe('with two fingers', () => {
    const open = (onContext?: (id: number) => boolean) => {
      const onSelect = vi.fn(), list = createBattleList({onSelect, onContext});
      list.setEntries([7, 9].map(id => ({id, name: 'Rat', healthPercent: 100, targeted: false})));
      const at = (id: number) => list.el.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
      const finger = (type: string, id: number, pointerId: number) =>
        at(id).dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId, bubbles: true}));
      const click = (id: number) => at(id).dispatchEvent(new MouseEvent('click', {detail: 1, bubbles: true}));
      return {onSelect, list, finger, click};
    };

    it.each([['first', [1, 2]], ['second', [2, 1]]] as const)('only the first counts, when the %s goes up first', (_, order) => {
      const {onSelect, list, finger, click} = open(), row = {1: 7, 2: 9};
      finger('pointerdown', 7, 1);
      finger('pointerdown', 9, 2);
      for (const pointer of order) { finger('pointerup', row[pointer], pointer); click(row[pointer]); }
      expect(onSelect.mock.calls.map(([id]) => id)).toEqual([7]);
      // The next tap is a first one again, also with a number that was the second before.
      finger('pointerdown', 9, 2);
      finger('pointerup', 9, 2);
      click(9);
      expect(onSelect.mock.calls.map(([id]) => id)).toEqual([7, 9]);
      list.destroy();
    });

    it('the second neither stops nor takes over a long press', () => {
      vi.useFakeTimers();
      const onContext = vi.fn(() => true), {list, finger} = open(onContext);
      finger('pointerdown', 7, 1);
      vi.advanceTimersByTime(300);
      finger('pointerdown', 9, 2);
      finger('pointerup', 9, 2);
      vi.advanceTimersByTime(200);
      expect(onContext.mock.calls.map(([id]: unknown[]) => id)).toEqual([7]);
      list.destroy();
      vi.useRealTimers();
    });

    it('a first one whose release was lost does not block the next', () => {
      const {onSelect, list, finger, click} = open();
      finger('pointerdown', 7, 1);
      list.setVisible(false);
      list.setVisible(true);
      finger('pointerdown', 9, 2);
      finger('pointerup', 9, 2);
      click(9);
      expect(onSelect.mock.calls.map(([id]) => id)).toEqual([9]);
      list.destroy();
    });
  });

  it('a creature that is gone while its row is pressed is not selected', () => {
    const onSelect = vi.fn(), list = createBattleList({onSelect});
    const rat = {id: 7, name: 'Rat', healthPercent: 100, targeted: false};
    list.setEntries([rat]);
    const row = list.el.querySelector<HTMLElement>('.entry')!;
    row.dispatchEvent(new PointerEvent('pointerdown', {pointerType: 'mouse', bubbles: true}));
    list.setEntries([{...rat, gone: true}]);
    // The row is hidden, so the click lands on what is around it.
    list.el.querySelector('.entries')!.dispatchEvent(new MouseEvent('click', {detail: 1, bubbles: true}));
    expect(onSelect).not.toHaveBeenCalled();
    list.destroy();
  });

  it('skull and shield stand on the line of the name, so that a row keeps its height', () => {
    const list = createBattleList({onSelect: vi.fn()});
    list.setEntries([{id: 7, name: 'Friend', healthPercent: 100, targeted: false, skull: 'Red', shield: 'Member'}]);
    const markers = list.el.querySelector<HTMLElement>('.markers')!, line = markers.parentElement!;
    expect(line).toBe(list.el.querySelector('.name')!.parentElement);
    expect(getComputedStyle(line).display).toBe('flex');
    expect(getComputedStyle(markers).whiteSpace).toBe('nowrap');
    expect(markers.title).toBe('☠ Red ⛨ Member'); // It can be too long for the line.
    list.destroy();
  });

  it('health colors follow the nameplate bands', () => {
    expect(healthColor(100)).toBe('#00bc00');
    expect(healthColor(50)).toBe('#a1a100');
    expect(healthColor(5)).toBe('#910f0f');
  });
});

describe('bindBattleList', () => {
  it('includes even the farthest creatures while the whole list is open', () => {
    vi.spyOn(screenLayout, 'isFinger').mockReturnValue(true);
    document.documentElement.style.setProperty('--rows', '3');
    const creatures = Array.from({length: 30}, (_, i) => ({id: 0x40000001 + i, name: 'Rat ' + i, x: 101, y: 100, z: 7, health: 80}));
    const world = Object.assign(new GameWorld(new GameProtocol()), {
      playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7, getAllCreatures: () => creatures,
    });
    const binding = bindBattleList(world, () => null);
    const list = binding.list.el;
    try {
      expect(list.querySelectorAll('.entry')).toHaveLength(25);
      list.querySelector<HTMLButtonElement>('.rest')!.click();
      expect(list.querySelectorAll('.entry')).toHaveLength(30);
      list.querySelector<HTMLButtonElement>('.drag-handle button')!.click();
      binding.refresh();
      expect(list.querySelectorAll('.entry')).toHaveLength(25);
    } finally { binding.destroy(); document.documentElement.style.removeProperty('--rows'); vi.restoreAllMocks(); }
  });

  it('lists same-floor living creatures by distance and routes taps to attackTarget', () => {
    const creatures = [
      { id: 1, name: 'me', x: 100, y: 100, z: 7, health: 100 },   // self
      { id: 2, name: 'Far Rat', x: 109, y: 100, z: 7, health: 80 },
      { id: 6, name: 'Outside', x: 110, y: 100, z: 7, health: 100 },
      { id: 3, name: 'Near Rat', x: 101, y: 100, z: 7, health: 50 },
      { id: 4, name: 'Dead', x: 100, y: 101, z: 7, health: 0 },   // dead
      { id: 5, name: 'Below', x: 100, y: 100, z: 8, health: 90 }, // other floor
    ];
    const world = Object.assign(new GameWorld(new GameProtocol()), {
      playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7,
      getAllCreatures: () => creatures,
    });
    const attackTarget = vi.fn();
    const combat = { attackTarget, targetId: 3 } as unknown as CombatBindingHandle;

    const binding = bindBattleList(world, () => combat);
    const names = [...document.querySelectorAll('.battle-list .name')].map((n) => n.textContent);
    expect(names).toEqual(['Near Rat', 'Far Rat']); // sorted, filtered
    expect(document.querySelector('.entry.targeted .name')?.textContent).toBe('Near Rat');

    (document.querySelector('.battle-list .entry') as HTMLButtonElement).click();
    expect(attackTarget).toHaveBeenCalledWith(3);
    binding.destroy();
    expect(document.querySelector('.battle-list')).toBeNull();
  });
});

describe('battle list with use-with armed', () => {
  it('applies the armed item to the tapped row instead of attacking', () => {
    const creatures = [{ id: 3, name: 'Rat', x: 101, y: 100, z: 7, health: 50 }];
    const world = Object.assign(new GameWorld(new GameProtocol()), {
      playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7,
      getAllCreatures: () => creatures,
    });
    const attackTarget = vi.fn();
    const combat = { attackTarget, targetId: 0 } as unknown as CombatBindingHandle;
    const use = { useWithArmed: true, useWithBattleTarget: vi.fn() };
    const binding = bindBattleList(world, () => combat, () => use);
    const row = document.querySelector('.battle-list .entry') as HTMLButtonElement;
    row.click();
    expect(use.useWithBattleTarget).toHaveBeenCalledWith(3);
    expect(attackTarget).not.toHaveBeenCalled();
    use.useWithArmed = false;
    row.click();
    expect(attackTarget).toHaveBeenCalledWith(3);
    expect(use.useWithBattleTarget).toHaveBeenCalledTimes(1);
    binding.destroy();
  });
});

describe('close button', () => {
  it('renders a ✕ that fires onClose', () => {
    let closed = 0;
    const list = createBattleList({ onSelect: () => {}, onClose: () => { closed++; } }, document.body);
    const btn = document.querySelector('.battle-list [aria-label="Close battle list"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    expect(closed).toBe(1);
    list.destroy();
  });

  it('keeps the header fixed — only the entries scroll (like the skill pane)', () => {
    const list = createBattleList({ onSelect: () => {} }, document.body);
    const styles = document.getElementById('battle-list-style')!.textContent!;
    // The scroll must live on .entries, not the root, or a long list
    // pushes the drag handle and ✕ out of view.
    const rootRule = styles.slice(styles.indexOf('.battle-list {'), styles.indexOf('}'));
    expect(rootRule).not.toContain('overflow-y: auto');
    expect(rootRule).toContain('overflow: hidden');
    expect(styles).toMatch(/\.battle-list \.entries \{[^}]*overflow-y: auto/);
    list.destroy();
  });

  it('re-showing does not override the flex layout with display:block', () => {
    const list = createBattleList({ onSelect: () => {} }, document.body);
    const el = document.querySelector('.battle-list') as HTMLElement;
    list.setVisible(false);
    list.setVisible(true);
    expect(el.style.display).not.toBe('block');
    expect(el.style.display).not.toBe('none');
    list.destroy();
  });
});

describe('party actions in the battle list', () => {
  const setup = (selfShield: 'Leader' | 'Member' | undefined, shield: 'Inviting you' | undefined) => {
    const creatures = [
      { id: 1, name: 'me', x: 100, y: 100, z: 7, health: 100, shield: selfShield },
      { id: 0x10000002, name: 'Friend', x: 101, y: 100, z: 7, health: 100, shield },
      { id: 0x40000001, name: 'Rat', x: 102, y: 100, z: 7, health: 100 },
    ];
    const world = Object.assign(new GameWorld(new GameProtocol()), {
      playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7,
      getAllCreatures: () => creatures,
      getCreature: (id: number) => creatures.find((c) => c.id === id),
    });
    const sent: number[][] = [];
    const protocol = new GameProtocol();
    const host = {
      party: protocol.party, isPlayerId: protocol.creature.isPlayerId, selfShield: () => selfShield,
      send: (p: { toUint8Array(): Uint8Array }) => { sent.push([...p.toUint8Array()]); return true; },
    };
    const { isMonsterId, isNpcId, isPlayerId } = protocol.creature;
    const combat = { targetId: 0, attackTarget: vi.fn(), attackNeeds: () => 'hold', fight: vi.fn() };
    const menuHost = { world, interactions: { floorItem: () => null }, combat, isMonster: isMonsterId, party: host, people: { isNpc: isNpcId, isPlayer: isPlayerId } } as unknown as TileMenuHost;
    const binding = bindBattleList(world, () => combat as unknown as CombatBindingHandle, () => null, document.body, host,
      (id, press, lookFirst) => openCreatureMenu(menuHost, id, press, lookFirst));
    return { binding, sent, combat };
  };
  const row = (name: string) => [...document.querySelectorAll('.battle-list .entry')]
    .find((e) => e.querySelector('.name')?.textContent === name) as HTMLButtonElement;
  const sheetLabels = () => [...document.querySelectorAll('.action-sheet button')].map((b) => b.textContent);

  it('a tap or click on a player opens their menu and attacks nobody; a monster is attacked at once', () => {
    const { binding, combat } = setup(undefined, undefined);
    row('Friend').click();
    expect(sheetLabels()).toEqual(['Follow', 'Push', 'Invite to party', 'Trade…', 'Message', 'Attack', 'Look', 'Cancel']);
    expect(combat.attackTarget).not.toHaveBeenCalled();
    row('Rat').click();
    expect(combat.attackTarget).toHaveBeenCalledExactlyOnceWith(0x40000001);
    binding.destroy();
  });

  it('a right-click has Look first, a long touch has it last', () => {
    vi.useFakeTimers();
    const { binding, combat } = setup(undefined, undefined);
    row('Friend').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(sheetLabels()[0]).toBe('Look');
    row('Rat').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 4, bubbles: true }));
    vi.advanceTimersByTime(500);
    expect(sheetLabels()).toEqual(['Attack', 'Follow', 'Push', 'Look', 'Cancel']);
    const sheet = document.querySelector('.action-sheet');
    // Some phones ask for a menu too, and count the release as a click.
    row('Rat').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    row('Rat').click();
    expect(document.querySelector('.action-sheet')).toBe(sheet);
    expect(combat.attackTarget).not.toHaveBeenCalled();
    binding.destroy();
    vi.useRealTimers();
  });

  it('right-click on a player offers the shield-correct action and sends it', () => {
    const { binding, sent } = setup(undefined, 'Inviting you');
    row('Friend').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(sheetLabels()).toContain('Join party');
    [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Join party')!.click();
    expect(sent).toEqual([[0xa4, 2, 0, 0, 0x10]]);
    binding.destroy();
  });

  it('monsters get nothing about a party', () => {
    const { binding } = setup(undefined, undefined);
    row('Rat').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(sheetLabels().join()).not.toContain('party');
    binding.destroy();
  });

  it('shows Leave party only while in a party', () => {
    const inside = setup('Member', undefined);
    const leave = document.querySelector('.battle-list .leave-party') as HTMLButtonElement;
    expect(leave.style.display).toBe('');
    leave.click();
    expect(inside.sent).toEqual([[0xa7]]);
    inside.binding.destroy();
    const outside = setup(undefined, undefined);
    expect((document.querySelector('.battle-list .leave-party') as HTMLButtonElement).style.display).toBe('none');
    outside.binding.destroy();
  });
});
