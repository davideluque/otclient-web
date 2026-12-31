// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setHotkeyItems } from '../lib/items/hotkeyItems';
import { ContainerManager } from '../lib/containers';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { DropAim } from '../lib/gamepad/useWithAim';
import { openInventoryScreen, type InventoryHost, type StartAt } from '../lib/gamepad/inventoryScreen';
import type { MapTileItem, UseOnItself } from '../lib/net/common/types';
import { setMissingButtons } from '../lib/ui/gamePanel';

const BAG = 1, SWORD = 2, GOLD = 3, FOOD = 4;

function setup(over: Partial<InventoryHost> = {}, open = true, start?: StartAt, useOnItself?: (id: number, count: number) => UseOnItself | null) {
  const containers = over.containers ?? new ContainerManager();
  const equipment = new Map<number, MapTileItem>([[3, { id: BAG }]]);
  const sent: unknown[][] = [];
  const log = (kind: string) => (...args: unknown[]) => [kind, ...args];
  const worn = new Set<() => void>();
  const client = {
    send: (packet: unknown[]) => { sent.push(packet); return true; },
    getProtocol: () => ({
      actions: { buildMoveThing: log('move'), buildUseItem: log('use'), buildUseItemWith: log('with'), useOnItself, buildLookAt: log('look') },
      containers: { buildClose: log('close'), buildUp: log('up') },
    }),
  };
  const screen = openInventoryScreen({
    client: client as never, containers, equipment,
    subscribeEquipment: run => { worn.add(run); return () => worn.delete(run); },
    player: () => ({ x: 10, y: 10, z: 7 }),
    renderThumb: () => null, capacity: () => 100,
    isContainer: id => id === BAG, isStackable: id => id === GOLD,
    useOnSelf: vi.fn(),
    wornIn: id => id === SWORD ? 6 : null, nameOf: () => null, useVerb: id => id === FOOD ? 'Eat' : null,
    needsTarget: () => false, armUseWith: vi.fn(), ...over,
  }, start);
  const show = (id: number, items: MapTileItem[], name = 'backpack') =>
    containers.open({ containerId: id, containerItemId: BAG, name, capacity: 8, hasParent: false, items } as never);
  if (open) { show(0, [{ id: GOLD, count: 40 }, { id: SWORD }, { id: FOOD }]); sent.length = 0; }
  const press = (input: string, repeat = false) =>
    screen.el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat } }));
  /** Picks the item up, or puts the carried one down. */
  const pick = () => {
    if (screen.el.querySelector('.gp-hints')?.textContent?.includes('Cancel')) press('activate');
    else { press('triangle'); choose('Move'); }
  };
  const tab = () => screen.el.querySelector('.gp-tabs [aria-pressed=true]')?.textContent;
  const wear = () => worn.forEach(run => run());
  return { screen, wear, containers, equipment, sent, show, press, pick, tab, hints: () => screen.el.querySelector('.gp-hints')?.textContent ?? '' };
}
function choose(label: string) {
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(button => button.textContent === label)!.click();
}

/** Moves the cursor by tapping a slot: the test page has no layout to steer through. */
const point = (el: HTMLElement, place: string, index: number) =>
  el.querySelector<HTMLElement>('.inv-cell[data-place="' + place + '"][data-index="' + index + '"]')!.click();

afterEach(() => { setHotkeyItems(null); document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); setMissingButtons([]); });

describe('inventory screen', () => {
  it('changes a full pile of coins with one press, and a smaller one only from the menu', () => {
    const useCoins = resolveProtocolProfile('860-canary').createGameProtocol().actions.useOnItself;
    const t = setup({ needsTarget: () => true, isStackable: () => true }, true, undefined, useCoins), at = { x: 0xffff, y: 64, z: 0 };
    t.show(0, [{ id: 3031, count: 100 }]);
    t.sent.length = 0;
    expect(t.hints()).toContain('Use');
    t.press('activate');
    expect(t.sent).toEqual([['with', at, 3031, 0, at, 3031, 0]]);
    t.show(0, [{ id: 3035, count: 7 }]);
    t.sent.length = 0;
    t.press('activate');
    t.press('hold-cross');
    expect(t.sent).toEqual([]);
    expect(t.hints()).not.toContain('Change');
    t.press('triangle');
    [...document.querySelectorAll('button')].find(b => b.textContent === 'Change 1 to 100 gold')!.click();
    expect(t.sent).toEqual([['with', at, 3035, 0, at, 3035, 0]]);
  });

  it('keeps the field distinct from a backpack of the same kind and drops onto it as a whole', () => {
    const containers = new ContainerManager();
    containers.open({ containerId: 13, containerItemId: BAG, name: 'field', field: true, capacity: 30, hasParent: false, items: [{ id: BAG }] });
    const t = setup({ containers });
    expect(t.tab()).toBe('Backpack');
    const field = () => t.screen.el.querySelectorAll('.inv-cell[data-place="13"]');
    expect(field()).toHaveLength(1);
    t.press('triangle');
    expect(document.querySelector('.action-sheet')?.textContent).not.toContain('to On the ground');
    choose('Move');
    t.press('r1');
    expect(t.tab()).toBe('On the ground');
    t.press('activate');
    expect(t.sent.at(-1)).toEqual(['move', { x: 0xffff, y: 64, z: 0 }, GOLD, 0, { x: 0xffff, y: 77, z: 255 }, 40]);
    containers.removeItem(13, 0);
    expect(field()).toHaveLength(1);
    expect(field()[0].querySelector('.inv-item')).toBeNull();
    t.screen.close();
  });

  it('opens the backpack, starts in it, and closes it again', () => {
    const t = setup({}, false);
    expect(t.sent).toEqual([['use', { x: 0xffff, y: 3, z: 0 }, BAG, 3, 0]]);
    t.show(0, [{ id: GOLD, count: 40 }]);
    expect(t.tab()).toBe('Backpack');
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['close', 0]);
    expect(document.querySelector('.inventory-screen')).toBeNull();
  });

  it('closes a bag that only arrives after the screen is gone', () => {
    const t = setup({}, false);
    t.press('back');
    expect(t.sent).toHaveLength(1);
    t.show(0, []);
    expect(t.sent.at(-1)).toEqual(['close', 0]);
  });

  it('leaves a window alone that opened under its number much later', () => {
    vi.useFakeTimers();
    const t = setup({}, false);
    vi.advanceTimersByTime(6000);
    t.press('back');
    t.show(0, [], 'chest');
    expect(t.sent.map(p => p[0])).toEqual(['use']);
  });

  it('leaves a container the player had open alone', () => {
    const t = setup();
    t.show(5, [{ id: GOLD, count: 3 }], 'dead rat');
    t.press('back');
    expect(t.sent).toEqual([['close', 0]]);
  });

  it('suggests the equipment slot for Move from the backpack', () => {
    const t = setup();
    point(t.screen.el, '0', 1);
    t.pick();
    expect(t.tab()).toBe('Equipment');
    expect(t.hints()).toContain('Wear');
    t.pick();
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 0x40, z: 1 }, SWORD, 1, { x: 0xffff, y: 6, z: 0 }, 1]]);
    expect(t.tab()).toBe('Backpack');
  });

  it('loots part of a stack onto the same coins in the backpack', () => {
    const t = setup();
    t.show(5, [{ id: GOLD, count: 20 }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.press('l2');
    t.pick(); t.pick();
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 0x45, z: 0 }, GOLD, 0, { x: 0xffff, y: 0x40, z: 0 }, 19]]);
  });

  it('sends nothing when the carried item is no longer where it was', () => {
    const t = setup();
    point(t.screen.el, '0', 1);
    t.pick();
    t.containers.addItem(0, { id: FOOD }); // Everything moves up one slot.
    t.pick();
    expect(t.sent).toEqual([]);
  });

  it('drops a carried item when its container closes', () => {
    const t = setup();
    t.show(5, [{ id: SWORD }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.pick();
    t.containers.close(5);
    expect(t.hints()).not.toContain('Cancel');
    t.press('activate');
    expect(t.sent.filter(p => p[0] === 'move')).toEqual([]);
  });

  it('circle first cancels a move, then leaves', () => {
    const t = setup();
    t.pick();
    t.press('back');
    expect(t.screen.el.isConnected).toBe(true);
    t.press('back');
    expect(t.screen.el.isConnected).toBe(false);
    expect(t.sent).toEqual([['close', 0]]);
  });

  it('leaves floor pickup to the tile menu and jumps between equipment and open bags', () => {
    const t = setup();
    t.show(5, [], 'depot');
    expect(t.screen.el.querySelector('[data-place=floor]')).toBeNull();
    t.press('l1'); expect(t.tab()).toBe('Equipment');
    t.press('l1'); expect(t.tab()).toBe('Depot');
    t.press('r1'); expect(t.tab()).toBe('Equipment');
  });

  it('does not take a bag on the ground for the backpack', () => {
    const t = setup({}, false);
    t.press('back'); document.body.replaceChildren();
    const u = setup({}, false);
    u.show(5, [{ id: SWORD }], 'bag'); // Same kind, open on the ground.
    point(u.screen.el, '5', 0);
    u.pick(); u.pick();
    expect(u.sent.at(-1)).toEqual(['move', { x: 0xffff, y: 0x45, z: 0 }, SWORD, 0, { x: 0xffff, y: 3, z: 0 }, 1]);
  });

  /** Windows that were open before the screen: `from` says where each was opened from. */
  function openBefore(...from: Array<'worn' | 'ground' | 'unknown'>): ContainerManager {
    const containers = new ContainerManager();
    from.forEach((where, at) => {
      const containerId = where === 'unknown' ? at : containers.nextFreeId(false, where === 'worn')!;
      containers.open({ containerId, containerItemId: BAG, name: where === 'ground' ? 'bag' : 'backpack', capacity: 8, hasParent: false, items: [{ id: GOLD, count: at + 1 }] } as never);
    });
    return containers;
  }

  it('sends nothing when the backpack is open already, and leaves it open (#800)', () => {
    const t = setup({ containers: openBefore('worn') }, false);
    expect(t.sent).toEqual([]);
    expect(t.tab()).toBe('Backpack');
    expect(t.screen.el.querySelector('.inv-cell.selected')?.getAttribute('data-place')).toBe('0');
    t.press('back');
    expect(t.sent).toEqual([]); // It stays open, as the player had it.
    expect(t.containers.get(0)).toBeDefined();
  });

  it('takes the only bag of that kind for the backpack rather than risk closing it (#800)', () => {
    const t = setup({ containers: openBefore('unknown') }, false);
    expect(t.sent).toEqual([]);
    expect(t.tab()).toBe('Backpack');
  });

  it('keeps the backpack and closes the oldest other window even when its number is higher', () => {
    const containers = openBefore('ground', 'worn', 'ground');
    containers.close(0);
    containers.open({ containerId: 0, containerItemId: 10, name: 'depot', capacity: 8, hasParent: false, items: [] } as never);
    const t = setup({ containers }, false);
    expect(t.sent).toEqual([['close', 2]]);
    expect(t.screen.el.querySelector('.inv-cell.selected')?.getAttribute('data-place')).toBe('1');
    expect(names(t)).toEqual(['Equipment', 'Backpack', 'Depot']);
    t.press('back');
    expect(t.sent).toEqual([['close', 2]]);
  });

  it('opens the backpack next to a bag of the same kind that came from the ground (#800)', () => {
    const t = setup({ containers: openBefore('ground') }, false);
    expect(t.sent).toEqual([['use', { x: 0xffff, y: 3, z: 0 }, BAG, 3, 1]]);
    t.show(1, [{ id: GOLD, count: 1 }]);
    expect(names(t)).toEqual(['Equipment', 'Backpack', 'Bag']);
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['close', 1]); // Only what this screen opened.
  });

  it('asks for the backpack again while the last screen is still closing it (#800)', () => {
    const t = setup({}, false);
    t.show(0, [{ id: GOLD, count: 1 }]);
    t.press('back'); // Sends the close. The window is listed until the server answers.
    document.body.replaceChildren();
    const u = setup({ containers: t.containers }, false);
    expect(u.sent).toEqual([['use', { x: 0xffff, y: 3, z: 0 }, BAG, 3, 1]]);
    expect(names(u)).toEqual(['Equipment', 'Backpack']);
    t.containers.close(0);
    expect(names(u)).toEqual(['Equipment', 'Backpack']);
    u.show(1, [{ id: GOLD, count: 1 }]);
    expect(u.screen.el.querySelector('.inv-cell.selected')?.getAttribute('data-place')).toBe('1');
    expect(u.sent).toHaveLength(1);
  });

  it('never uses the backpack a second time when a window closes (#800)', () => {
    const t = setup({ containers: openBefore('worn') }, false);
    t.containers.close(0); // Closed by the server, for any reason.
    expect(t.sent).toEqual([]);
    expect(names(t)).toEqual(['Equipment']);
  });

  it('sends loot to the worn backpack after the old one was dropped', () => {
    const t = setup();
    t.equipment.set(3, { id: BAG });
    t.wear();
    t.show(5, [{ id: SWORD }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.pick(); t.pick();
    expect(t.sent.at(-1)).toEqual(['move', { x: 0xffff, y: 0x45, z: 0 }, SWORD, 0, { x: 0xffff, y: 3, z: 0 }, 1]);
  });

  it.each([1, 4, 6, 9])('wears slot %i with one press and takes it off with one press', slot => {
    const t = setup({ wornIn: () => slot });
    point(t.screen.el, '0', 1);
    expect(t.hints()).toContain('Use');
    expect(t.hints()).not.toContain('on yourself');
    t.press('activate');
    const worn = { x: 0xffff, y: slot, z: 0 };
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 64, z: 1 }, SWORD, 1, worn, 1]]);
    t.equipment.set(slot, { id: SWORD }); t.wear();
    point(t.screen.el, 'worn', [2, 1, 3, 6, 4, 5, 9].indexOf(slot));
    t.press('activate');
    expect(t.sent[1]).toEqual(['move', worn, SWORD, slot, { x: 0xffff, y: 3, z: 0 }, 1]);
  });

  it('does what the button does when a hint is clicked with a pointer', () => {
    const t = setup();
    const hint = (label: string) => [...t.screen.el.querySelectorAll<HTMLElement>('.gp-hints span')].find(s => s.textContent === label)!;
    point(t.screen.el, '0', 1);
    hint('More').click(); choose('Move');
    expect(t.hints()).toContain('Cancel');
    hint('Cancel, hold: Close').click();
    expect(t.hints()).toContain('Use');
    hint('Close').click();
    expect(document.querySelector('.inventory-screen')).toBeNull();
  });

  it('forgets a backpack window that never came before its number is used again', () => {
    const t = setup({}, false);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 6000);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    t.screen.update(6100);
    t.equipment.set(5, { id: BAG }); t.wear();
    point(t.screen.el, 'worn', 5);
    t.press('activate');
    expect(t.sent[1][4]).toBe(0);
    t.show(0, [{ id: SWORD }], 'bag');
    t.show(5, [{ id: SWORD }], 'dead rat');
    point(t.screen.el, '5', 0);
    t.pick(); t.pick();
    expect(t.sent.at(-1)).toEqual(['move', { x: 0xffff, y: 0x45, z: 0 }, SWORD, 0, { x: 0xffff, y: 3, z: 0 }, 1]);
    clock.mockRestore();
  });

  it('leaves the backpack open when a bag of the same kind on the ground is closed', () => {
    const containers = openBefore('ground');
    const t = setup({ containers }, false);
    t.show(t.sent[0][4] as number, []);
    containers.close(0);
    expect(t.sent).toHaveLength(1);
  });

  it('does not open a different bag of the same kind after a late press', () => {
    const t = setup();
    t.show(0, [{ id: BAG }]);
    expect(t.hints()).toContain('Open');
    expect(t.hints()).not.toContain('yourself');
    t.screen.el.dispatchEvent(new Event('pad-press'));
    t.containers.updateItem(0, 0, { id: BAG });
    t.press('activate');
    expect(t.sent).toEqual([]);
  });

  it('shows a new capacity without another press', () => {
    let free = 100;
    const t = setup({ capacity: () => free });
    t.screen.update(1000);
    free = 40;
    t.screen.update(2000);
    expect(t.screen.el.querySelector('.capacity')?.textContent).toBe('Capacity 40 oz');
  });

  it('looks at nothing when another bag took the slot while the choices were open', () => {
    const t = setup();
    t.show(0, [{ id: BAG }, { id: BAG }]);
    point(t.screen.el, '0', 0); t.press('back'); // Picked up by the second tap: put back.
    t.press('triangle');
    t.containers.removeItem(0, 0);
    [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Look')!.click();
    expect(t.sent).toEqual([]);
  });

  it('looks at the selected item, then moves the selected part into another open bag', () => {
    const t = setup();
    t.show(5, [], 'depot');
    t.press('l2');
    t.press('triangle'); choose('Look');
    t.press('triangle'); choose('Move 39 to Depot');
    const from = { x: 0xffff, y: 64, z: 0 };
    expect(t.sent).toEqual([['look', from, GOLD, 0], ['move', from, GOLD, 0, { x: 0xffff, y: 69, z: 255 }, 39]]);
  });

  it('offers the worn backpack for an item worn or in another bag', () => {
    const t = setup();
    t.show(5, [{ id: GOLD, count: 3 }], 'depot');
    point(t.screen.el, '5', 0);
    t.press('triangle'); choose('Move 3 to Backpack');
    t.equipment.set(6, { id: SWORD }); t.wear();
    point(t.screen.el, 'worn', 3);
    t.press('triangle'); choose('Move to Backpack');
    const pack = { x: 0xffff, y: 3, z: 0 };
    expect(t.sent).toEqual([
      ['move', { x: 0xffff, y: 69, z: 0 }, GOLD, 0, pack, 3],
      ['move', { x: 0xffff, y: 6, z: 0 }, SWORD, 6, pack, 1],
    ]);
  });

  it.each(['source', 'destination'])('moves nothing after its %s was replaced', which => {
    const t = setup();
    t.show(5, [], 'depot');
    t.press('triangle');
    if (which === 'source') t.containers.updateItem(0, 0, { id: GOLD, count: 40 });
    else t.show(5, [], 'depot');
    choose('Move 40 to Depot');
    expect(t.sent).toEqual([]);
  });

  it.each(['Move', 'Use with…', 'Select 1'])('checks the item again for %s in More', label => {
    setMissingButtons(['r2']);
    const armUseWith = vi.fn(), t = setup({ armUseWith });
    t.press('triangle');
    t.containers.addItem(0, { id: GOLD, count: 40 });
    choose(label);
    expect(t.sent).toEqual([]);
    expect(armUseWith).not.toHaveBeenCalled();
    expect(t.hints()).toContain('Drop 40');
    expect(t.hints()).not.toContain('Cancel');
  });

  it.each(['activate', 'hold-cross', 'square', 'hold-square'])('never redirects %s to a replacement of the same kind', input => {
    const useOnSelf = vi.fn(), armUseWith = vi.fn(), aimDrop = vi.fn();
    const t = setup({ needsTarget: () => true, useOnSelf, armUseWith, aimDrop });
    expect(t.screen.el.dataset.padHolds).toBe('cross square');
    t.screen.el.dispatchEvent(new CustomEvent('pad-press', { detail: input.includes('square') ? 'square' : 'cross' }));
    t.containers.updateItem(0, 0, { id: GOLD, count: 40 });
    t.press(input);
    expect(t.sent).toEqual([]);
    for (const action of [useOnSelf, armUseWith, aimDrop]) expect(action).not.toHaveBeenCalled();
  });

  it('does not trade a replacement item', () => {
    const give = vi.fn(), t = setup({ offer: { name: 'Friend', give } });
    expect(t.hints()).toContain('Offer');
    t.screen.el.dispatchEvent(new Event('pad-press'));
    t.containers.removeItem(0, 0);
    t.press('activate');
    expect(give).not.toHaveBeenCalled();
    expect(t.sent).toEqual([]);
  });

  it('does not drop an item that arrived in an empty slot during a press', () => {
    const t = setup();
    point(t.screen.el, '0', 3);
    t.screen.el.dispatchEvent(new CustomEvent('pad-press', { detail: 'square' }));
    t.containers.addItem(0, { id: FOOD });
    t.press('square');
    expect(t.sent).toEqual([]);
  });

  it('does not drop a different amount on release', () => {
    const t = setup();
    t.press('r2');
    t.screen.el.dispatchEvent(new CustomEvent('pad-press', { detail: 'square' }));
    t.press('l2');
    t.press('square');
    expect(t.sent).toEqual([]);
  });

  it('picks up with the space bar, once while it is held', () => {
    const t = setup();
    const body = t.screen.el.querySelector('.inv-body')!;
    const space = (repeat: boolean) => body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat, bubbles: true, cancelable: true }));
    space(false); space(true);
    expect(t.hints()).toContain('Cancel');
  });

  it('redraws both piles when the amount changes in hand, and forgets it afterwards', () => {
    const t = setup();
    t.pick();
    t.press('l2');
    expect(t.screen.el.querySelector('.carried b')?.textContent).toBe('39');
    t.press('back');
    expect(t.screen.el.querySelector('output')?.textContent).toBe('40 / 40');
    t.press('l2');
    t.containers.updateItem(0, 0, { id: GOLD, count: 10 });
    expect(t.screen.el.querySelector('output')?.textContent).toBe('10 / 10');
  });

  it('chooses an amount from More when the controller has no L2 or R2 (#781)', () => {
    setMissingButtons(['l2']);
    const t = setup();
    const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')];
    expect(t.screen.el.querySelector('.gp-stepper .gp-key')).toBeNull();
    expect(t.screen.el.querySelector('output')?.textContent).toBe('40 / 40');
    t.press('triangle');
    expect(choices().map(b => b.textContent)).toEqual(expect.arrayContaining(['Select 1', 'Select half (20)']));
    choices().find(b => b.textContent === 'Select half (20)')!.click();
    expect(t.screen.el.querySelector('output')?.textContent).toBe('20 / 40');
    t.press('triangle');
    expect(choices().map(b => b.textContent)).toEqual(expect.arrayContaining(['Select 1', 'Select all (40)']));
    expect(t.hints()).toContain('Drop 20');
    choices().find(b => b.textContent === 'Select 1')!.click();
    t.pick();
    expect(t.screen.el.querySelector('.carried b')?.textContent ?? '1').toBe('1');
  });

  it('offers no amounts in More with both triggers, or for a single thing', () => {
    const t = setup();
    t.press('triangle');
    const labels = () => [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);
    expect(labels().some(l => l?.startsWith('Select'))).toBe(false);
    expect(t.screen.el.querySelectorAll('.gp-stepper .gp-key')).toHaveLength(2);
    document.querySelector<HTMLElement>('.action-sheet button:last-child')?.click();
    setMissingButtons(['l2', 'r2']);
    document.body.querySelector('.action-sheet-backdrop')?.remove();
    const single = setup();
    point(single.screen.el, '0', 1);
    single.press('triangle');
    expect(labels().some(l => l?.startsWith('Select'))).toBe(false);
  });

  it('drops the selected amount at the player, and one item without a number', () => {
    const t = setup();
    t.press('r2'); t.press('r2');
    expect(t.hints()).toContain('Drop 2, hold: choose the place');
    expect(t.screen.el.querySelector('.inv-info')?.textContent).toContain('40 in this pile');
    t.press('square');
    point(t.screen.el, '0', 1);
    expect(t.hints()).toContain('Drop, hold: choose the place');
    t.press('square');
    expect(t.sent).toEqual([
      ['move', { x: 0xffff, y: 64, z: 0 }, GOLD, 0, { x: 10, y: 10, z: 7 }, 2],
      ['move', { x: 0xffff, y: 64, z: 1 }, SWORD, 1, { x: 10, y: 10, z: 7 }, 1],
    ]);
  });

  it('backs out of choosing a tile onto the same pile, then drops there once', () => {
    const aimDrop = vi.fn<(drop: DropAim) => void>();
    const t = setup({ aimDrop, nameOf: () => 'health potion' });
    t.show(0, [{ id: FOOD }, { id: GOLD, count: 26 }]);
    point(t.screen.el, '0', 1);
    t.press('l2');
    t.press('hold-square');
    expect(t.screen.el.isConnected).toBe(false);
    expect(t.sent).toEqual([]);
    const drop = aimDrop.mock.calls[0][0];
    expect(drop).toMatchObject({ label: 'Drop 25 health potions', amount: 25 });
    drop.done(null);
    expect(t.screen.el.isConnected).toBe(true);
    expect(t.screen.el.querySelector('.inv-cell.selected')?.getAttribute('data-index')).toBe('1');
    expect(t.hints()).toContain('Drop 25');
    t.press('hold-square');
    const at = { x: 12, y: 9, z: 7 };
    aimDrop.mock.calls[1][0].done(at);
    expect(t.sent).toEqual([['move', { x: 0xffff, y: 64, z: 1 }, GOLD, 1, at, 25], ['close', 0]]);
  });

  it('never drops a replacement stack when a tile is confirmed later', () => {
    const aimDrop = vi.fn<(drop: DropAim) => void>();
    const t = setup({ aimDrop, containers: openBefore('worn') }, false);
    t.press('hold-square');
    t.containers.updateItem(0, 0, { id: GOLD, count: 1 });
    aimDrop.mock.calls[0][0].done({ x: 11, y: 10, z: 7 });
    expect(t.sent).toEqual([]);
  });

  it('finds the same pile and amount on return after the list shifted', () => {
    const aimDrop = vi.fn<(drop: DropAim) => void>();
    const t = setup({ aimDrop });
    t.press('l2');
    t.press('hold-square');
    t.containers.addItem(0, { id: FOOD });
    aimDrop.mock.calls[0][0].done(null);
    expect(t.screen.el.querySelector('.inv-cell.selected')?.getAttribute('data-index')).toBe('1');
    expect(t.hints()).toContain('Drop 39');
    expect(t.sent).toEqual([]);
  });

  it('aims an item that needs a target, and keeps its bag open for that', () => {
    const armUseWith = vi.fn();
    const t = setup({ armUseWith, needsTarget: id => id === FOOD });
    point(t.screen.el, '0', 2);
    expect(t.hints()).toContain('Use, hold: on yourself');
    t.press('activate');
    expect(armUseWith.mock.calls[0][0]).toEqual({ position: { x: 0xffff, y: 0x40, z: 2 }, thingId: FOOD, stackPos: 2 });
    expect(t.sent).toEqual([]);
    const valid = armUseWith.mock.calls[0][2];
    expect(valid()).toBe(true);
    t.containers.updateItem(0, 2, { id: FOOD });
    expect(valid()).toBe(false);
    armUseWith.mock.calls[0][1]();
    expect(t.sent).toEqual([['close', 0]]);
    expect(t.screen.el.isConnected).toBe(false);
  });

  describe('what needs a target (#895)', () => {
    const with_ = (name: string | null) => {
      const armUseWith = vi.fn(), useOnSelf = vi.fn();
      const t = setup({ armUseWith, useOnSelf, needsTarget: id => id === FOOD, nameOf: () => name });
      point(t.screen.el, '0', 2);
      return { t, armUseWith, useOnSelf };
    };

    it.each(['strong health potion', 'mana potion', 'ultimate healing rune', 'antidote rune'])('uses %s on you with held cross, and stays open for the next', name => {
      const { t, armUseWith, useOnSelf } = with_(name);
      expect(t.hints()).toContain('Use, hold: on yourself');
      t.press('hold-cross');
      expect(useOnSelf).toHaveBeenCalledWith({ position: { x: 0xffff, y: 0x40, z: 2 }, thingId: FOOD, stackPos: 2 });
      expect(armUseWith).not.toHaveBeenCalled();
      expect(t.screen.el.isConnected).toBe(true);
    });

    it.each(['sudden death rune', null])('does not offer it in More for %s', name => {
      const { t, useOnSelf } = with_(name);
      t.press('triangle');
      const labels = [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);
      expect(labels).toContain('Use with…');
      expect(labels).not.toContain('Use on yourself');
      expect(useOnSelf).not.toHaveBeenCalled();
    });

    it.each(['health potion', 'healing rune', 'sudden death rune', 'interdimensional potion', 'vial of slime', 'rope', null])('never uses %s on you: cross asks where', name => {
      const { t, armUseWith, useOnSelf } = with_(name);
      const good = [null, 'health potion', 'healing rune'].includes(name);
      expect(t.hints().includes('on yourself')).toBe(good);
      if (!good) { t.press('hold-cross'); expect(useOnSelf).not.toHaveBeenCalled(); }
      t.press('activate');
      expect(useOnSelf).not.toHaveBeenCalled();
      expect(armUseWith).toHaveBeenCalledOnce();
    });

    it('arms Use with from More and ignores a hold on equipment', () => {
      const { t, armUseWith, useOnSelf } = with_('health potion');
      point(t.screen.el, '0', 1);
      t.press('hold-cross');
      expect(armUseWith).not.toHaveBeenCalled();
      point(t.screen.el, '0', 2);
      t.press('triangle'); choose('Use with…');
      expect(armUseWith).toHaveBeenCalledOnce();
      expect(useOnSelf).not.toHaveBeenCalled();
    });
  });

  it('eats with the cross button and names what it does', () => {
    const t = setup();
    point(t.screen.el, '0', 2);
    expect(t.hints()).toContain('Use');
    t.press('activate');
    expect(t.sent).toEqual([['use', { x: 0xffff, y: 0x40, z: 2 }, FOOD, 2, 0]]);
  });

  describe('tap and hold (#832)', () => {
    const holds = (t: ReturnType<typeof setup>) => t.screen.el.dataset.padHolds;

    it('names both jobs of a button, and marks only those that have two', () => {
      const t = setup();
      point(t.screen.el, '0', 2);
      expect(t.hints()).toBe('TopMoreLeftDrop, hold: choose the placeRightCloseBottomUse');
      expect(holds(t)).toBe('square');
      point(t.screen.el, '0', 1);
      expect(t.hints()).toBe('TopMoreLeftDrop, hold: choose the placeRightCloseBottomUse');
      point(t.screen.el, '0', 6); // Empty.
      expect(holds(t)).toBe('');
    });

    it('picks up with More and puts down with one press', () => {
      const t = setup();
      point(t.screen.el, '0', 1);
      t.pick();
      expect(t.hints()).toBe('RightCancel, hold: CloseBottomWear');
      expect(holds(t)).toBe('circle'); // Cross acts on the press now.
      t.press('activate');
      expect(t.sent).toEqual([['move', { x: 0xffff, y: 0x40, z: 1 }, SWORD, 1, { x: 0xffff, y: 6, z: 0 }, 1]]);
    });

    it('closes everything with a held circle, also with an item in hand', () => {
      const t = setup();
      t.pick();
      t.press('hold-circle');
      expect(t.screen.el.isConnected).toBe(false);
      expect(t.sent).toEqual([['close', 0]]);
    });

    it('does nothing when another item slid under the cursor during the press', () => {
      const t = setup();
      point(t.screen.el, '0', 2);
      for (const input of ['activate', 'hold-cross']) {
        t.screen.el.dispatchEvent(new Event('pad-press'));
        t.containers.addItem(0, { id: FOOD });
        t.press(input);
        expect(t.sent).toEqual([]);
        expect(t.hints()).not.toContain('Cancel');
      }
      t.screen.el.dispatchEvent(new Event('pad-press'));
      t.press('activate'); // The next press is for what lies there now.
      expect(t.sent).toHaveLength(1);
    });

    it('a pointer that picks another item during the press does not redirect it', () => {
      const t = setup();
      point(t.screen.el, '0', 1);
      t.screen.el.dispatchEvent(new Event('pad-press'));
      const food = t.screen.el.querySelector<HTMLElement>('.inv-cell[data-place="0"][data-index="2"]')!;
      food.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      food.click();
      t.press('activate');
      expect(t.sent).toEqual([]);
    });

    it('a clicked hint is for what is selected now, also after a press that was cancelled', () => {
      const t = setup();
      t.screen.el.dispatchEvent(new Event('pad-press')); // Let go while the ring filled.
      point(t.screen.el, '0', 2);
      const hint = [...t.screen.el.querySelectorAll<HTMLElement>('.gp-hints span')].find(s => s.textContent === 'Use')!;
      hint.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      hint.click();
      expect(t.sent).toHaveLength(1);
    });

    it('puts food on a hotkey from More without eating it', () => {
      const t = setup(), putOnHotkey = vi.fn();
      setHotkeyItems({
        kinds: { isContainer: () => false, needsTarget: () => false, useVerb: () => 'Eat', wornIn: () => null, nameOf: () => 'ham' },
        picture: () => null, holdsFluid: () => false, special: () => false, carried: () => [], openBags: () => 0, notice: vi.fn(), use: vi.fn(), putOnHotkey,
      });
      point(t.screen.el, '0', 2);
      t.press('triangle');
      [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Put on a hotkey…')!.click();
      expect(putOnHotkey).toHaveBeenCalledWith(['item:use:4']);
      expect(t.sent.some(([action]) => action === 'use')).toBe(false);
      expect(t.screen.el.isConnected).toBe(false);
    });

    it('lists using and moving under More as well', () => {
      const t = setup();
      point(t.screen.el, '0', 2);
      t.press('triangle');
      const names = () => [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);
      expect(names().slice(0, 3)).toEqual(['Look', 'Use with…', 'Move']);
      [...document.querySelectorAll<HTMLElement>('.action-sheet button')].find(b => b.textContent === 'Move')!.click();
      expect(t.hints()).toContain('Cancel');
    });
  });

  describe('opened on another window (#766)', () => {
    function on(closes: boolean) {
      const containers = new ContainerManager();
      containers.open({ containerId: 5, containerItemId: 9, name: 'chest', capacity: 8, hasParent: false, items: [{ id: FOOD }, { id: GOLD, count: 7 }] } as never);
      return setup({ containers }, false, { place: 5, index: 1, closes });
    }
    it('starts on the item there, which one press picks up', () => {
      const t = on(false);
      t.pick(); t.pick();
      expect(t.sent.filter(packet => packet[0] === 'move').map(packet => packet[2])).toEqual([GOLD]);
    });
    it('closes a chest with itself, and leaves a body open', () => {
      for (const closes of [true, false]) {
        const t = on(closes);
        t.press('back');
        expect(t.screen.el.isConnected).toBe(false);
        expect(t.containers.isClosing(5)).toBe(closes);
      }
    });
  });

  it('has every place from the first frame, and none moves when the backpack arrives (#800)', () => {
    const t = setup({}, false);
    const layout = () => [...t.screen.el.querySelectorAll<HTMLElement>('.inv-section')].map(s =>
      [s.querySelector('.inv-name')?.textContent, s.querySelectorAll('.inv-cell').length]);
    t.show(0, [], 'backpack');
    const known = layout();
    expect(known.map(([name]) => name)).toEqual(['Equipment', 'Backpack']);
    t.press('back');
    t.containers.close(0);
    const again = setup({}, false);
    const seen = [...again.screen.el.querySelectorAll<HTMLElement>('.inv-section')].map(s =>
      [s.querySelector('.inv-name')?.textContent, s.querySelectorAll('.inv-cell').length]);
    expect(seen).toEqual(known);
    expect(again.tab()).toBe('Backpack');
  });

  it('opens a bag beside the outer one, and circle goes back up before it closes (#805)', () => {
    const t = setup();
    t.show(0, [{ id: GOLD, count: 5 }, { id: BAG }]);
    point(t.screen.el, '0', 1);
    t.press('activate');
    const inner = t.sent.at(-1)![4] as number;
    t.show(inner, [{ id: SWORD }], 'bag');
    const names = () => [...t.screen.el.querySelectorAll('.inv-name')].map(n => n.textContent);
    expect(names()).toEqual(['Equipment', 'Backpack', 'Bag']);
    expect(t.hints()).toContain('Back to Backpack');
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['close', inner]);
    expect(names()).toEqual(['Equipment', 'Backpack']);
    expect(t.screen.el.querySelector<HTMLElement>('.inv-cell.selected')?.dataset.index).toBe('1');
    t.containers.close(inner);
    t.press('back');
    expect(t.screen.el.isConnected).toBe(false);
  });

  it('puts a carried item into the outer bag', () => {
    const t = setup();
    t.show(0, [{ id: BAG }]);
    point(t.screen.el, '0', 0); t.press('back');
    t.press('activate');
    const inner = t.sent.at(-1)![4] as number;
    t.show(inner, [{ id: FOOD }], 'bag');
    t.pick();
    point(t.screen.el, String(inner), -1);
    expect(t.sent.at(-1)).toEqual(['move', { x: 0xffff, y: 0x40 + inner, z: 0 }, FOOD, 0, { x: 0xffff, y: 0x40 + inner, z: 254 }, 1]);
  });

  it('goes up on the server when the outer window is not open here', () => {
    const t = setup();
    t.containers.open({ containerId: 5, containerItemId: BAG, name: 'bag', capacity: 8, hasParent: true, items: [] } as never);
    point(t.screen.el, '5', 0);
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['up', 5]);
    expect(t.screen.el.isConnected).toBe(true);
  });

  it('closes a body on the floor and the screen with one circle, after a bag in it led back to it', () => {
    const containers = new ContainerManager(), body = containers.nextFreeId(true, false, { x: 11, y: 10, z: 7 })!;
    // As an 8.60 server says it: the tile is around the body.
    const show = () => containers.open({ containerId: body, containerItemId: 9, name: 'dead rat', capacity: 8, hasParent: true, items: [{ id: BAG }] } as never);
    show();
    const t = setup({ containers, equipment: new Map() }, false, { place: body, index: 0, closes: false });
    expect(t.hints()).not.toContain('Back to');
    t.press('activate');
    const inner = t.sent.at(-1)![4] as number;
    containers.open({ containerId: inner, containerItemId: BAG, name: 'bag', capacity: 8, hasParent: true, items: [] } as never);
    expect(t.hints()).toContain('Back to Dead rat');
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['close', inner]);
    containers.close(inner);
    t.press('back');
    expect(t.sent.filter(([what, id]) => what === 'up' || what === 'close' && id === body)).toEqual([['close', body]]);
    expect(t.screen.el.isConnected).toBe(false);
  });

  it('leaves the body open when the screen closes from another place', () => {
    const containers = new ContainerManager(), body = containers.nextFreeId(true, false, { x: 11, y: 10, z: 7 })!;
    containers.open({ containerId: body, containerItemId: 9, name: 'dead rat', capacity: 8, hasParent: true, items: [{ id: SWORD }] } as never);
    const t = setup({ containers }, false, { place: body, index: 0, closes: false });
    t.press('l1');
    t.press('back');
    expect(t.screen.el.isConnected).toBe(false);
    expect(containers.isClosing(body)).toBe(false);
  });

  it('knows that a bag was picked up from the floor into another one', () => {
    const containers = new ContainerManager(), id = containers.nextFreeId(false, false, { x: 11, y: 10, z: 7 })!;
    const show = () => containers.open({ containerId: id, containerItemId: BAG, name: 'bag', capacity: 8, hasParent: true, items: [] } as never);
    show();
    expect(containers.get(id)!.hasParent).toBe(false);
    const t = setup({ containers }, false);
    expect(t.screen.el.querySelector('[data-place=floor]')).toBeNull();
    containers.tookOffFloor(BAG, { x: 11, y: 10, z: 7 }); // The tile menu reported the pickup.
    show();
    expect(containers.get(id)!.hasParent).toBe(true);
  });

  it('takes the outer bag for another one, also when it looks the same and comes together with a change', () => {
    const t = setup(), bag = { containerId: 5, containerItemId: BAG, name: 'bag', capacity: 8, hasParent: true, items: [{ id: SWORD }] };
    t.containers.open(bag as never);
    const inner = t.containers.get(5)!.items[0];
    point(t.screen.el, '5', 0);
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['up', 5]);
    t.containers.open(structuredClone(bag) as never, true);
    expect(t.containers.get(5)!.items[0]).not.toBe(inner);
  });

  const names = (t: ReturnType<typeof setup>) => [...t.screen.el.querySelectorAll('.inv-name')].map(n => n.textContent);
  /** A backpack in window 0 with these things, and the bag at `index` opened from it. */
  const nested = (items: MapTileItem[], index: number) => {
    const t = setup();
    t.show(0, items);
    const open = (at: number) => { point(t.screen.el, '0', at); t.press('activate'); return t.sent.at(-1)![4] as number; };
    return { ...t, open, inner: open(index) };
  };

  it('keeps the backpack before a body that was open already', () => {
    const containers = new ContainerManager();
    containers.open({ containerId: 0, containerItemId: 9, name: 'dead rat', capacity: 8, hasParent: false, items: [] } as never);
    const t = setup({ containers }, false);
    expect(names(t)).toEqual(['Equipment', 'Backpack', 'Dead rat']);
    t.show(t.sent[0][4] as number, []);
    expect(names(t)).toEqual(['Equipment', 'Backpack', 'Dead rat']);
  });

  it('comes back to the bag itself after things moved in the outer one', () => {
    const t = nested([{ id: GOLD, count: 5 }, { id: BAG }], 1);
    t.show(t.inner, [{ id: SWORD }], 'bag');
    t.containers.addItem(0, { id: SWORD });
    t.press('back');
    expect(t.screen.el.querySelector<HTMLElement>('.inv-cell.selected')?.dataset.index).toBe('2');
  });

  it('selects an open inner bag without sending a second use that would close it', () => {
    const t = nested([{ id: FOOD }, { id: BAG }], 1);
    t.show(t.inner, [{ id: SWORD }], 'bag');
    point(t.screen.el, '0', 1);
    t.press('activate');
    expect(t.tab()).toBe('Bag');
    expect(t.sent).toHaveLength(1);
  });

  it('forgets where a bag came from when the outer window closes and its number is used again', () => {
    const t = nested([{ id: BAG }, { id: BAG }], 1);
    t.show(t.inner, [{ id: BAG }], 'bag');
    t.containers.close(0);
    point(t.screen.el, String(t.inner), 0); t.press('back'); // Picked up by the second tap: put back.
    t.press('activate');
    const next = t.sent.at(-1)![4] as number;
    expect(next).toBe(0);
    t.show(next, [{ id: SWORD }], 'bag');
    expect(names(t)).toEqual(['Equipment', 'Bag', 'Bag']);
  });

  it('closes the older inner bag for a third and uses Up to return to it', () => {
    const t = nested([{ id: FOOD }, { id: BAG }], 1);
    t.show(t.inner, [{ id: BAG }], 'bag');
    t.press('activate');
    const third = t.sent.at(-1)![4] as number;
    t.containers.open({ containerId: third, containerItemId: BAG, name: 'pouch', capacity: 8, hasParent: true, items: [] } as never);
    expect(t.sent.at(-1)).toEqual(['close', t.inner]);
    expect(names(t)).toEqual(['Equipment', 'Backpack', 'Pouch']);
    t.containers.close(t.inner);
    t.press('back');
    expect(t.sent.at(-1)).toEqual(['up', third]);
    expect(t.containers.isClosing(0)).toBe(false);
  });

  it('shows the last of two bags that were opened before either came', () => {
    const t = nested([{ id: BAG }, { id: SWORD }, { id: BAG }], 2);
    const second = t.open(0);
    expect(second).not.toBe(t.inner);
    t.show(second, [{ id: FOOD }], 'bag');
    t.show(t.inner, [{ id: GOLD, count: 2 }], 'bag');
    expect(t.sent.at(-1)).toEqual(['close', second]);
    expect(t.screen.el.querySelector<HTMLElement>('.inv-cell.selected')?.dataset.place).toBe(String(t.inner));
    t.press('back');
    expect(names(t)).toEqual(['Equipment', 'Backpack']);
  });

  it('keeps holding an item over a backpack that has not come yet', () => {
    const t = setup({}, false);
    t.equipment.set(6, { id: SWORD }); t.wear();
    point(t.screen.el, 'worn', 3);
    if (!t.hints().includes('Cancel')) t.pick();
    const cell = t.screen.el.querySelector<HTMLElement>('.inv-cell[data-place="0"]')!;
    cell.click(); t.pick();
    expect(t.sent.map(p => p[0])).toEqual(['use']);
    expect(t.hints()).toContain('Cancel');
    t.show(0, []);
    t.pick();
    expect(t.sent.at(-1)?.[0]).toBe('move');
  });
});

it('puts the list action and Look last in More for the selected item in an open body', () => {
  const toggle = vi.fn();
  const t = setup({ lootAction: id => ({ label: 'Always loot this', onSelect: () => toggle(id) }) });
  t.show(5, [{ id: GOLD, count: 3 }], 'dead rat');
  point(t.screen.el, '5', 0);
  t.press('triangle');
  const labels = [...document.querySelectorAll('.action-sheet .gp-list button')].map(button => button.textContent);
  expect(labels.slice(-2)).toEqual(['Always loot this', 'Look']);
  choose('Always loot this');
  expect(toggle).toHaveBeenCalledExactlyOnceWith(GOLD);
  t.screen.close();
});
