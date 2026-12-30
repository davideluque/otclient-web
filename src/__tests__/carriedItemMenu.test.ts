import { expect, it, vi } from 'vitest';
import { carriedItemMenu, type CarriedItemOptions, type CarriedPlace } from '../lib/jamera/carriedItemMenu';
import type { GameClient } from '../lib/net/common/GameClient';
import { useCoins } from '../lib/net/8.6/canary/coins';

const position = { x: 0xffff, y: 64, z: 2 };
const slot = (number: number) => ({ x: 0xffff, y: number, z: 0 });
const SWORD = 10, POTION = 11, RUNE = 12, ROPE = 13, FOOD = 14, BAG = 15, UNNAMED = 16;
const names = new Map([[SWORD, 'magic sword'], [POTION, 'strong health potion'], [RUNE, 'sudden death rune'], [ROPE, 'rope'], [FOOD, 'ham']]);

function setup(id: number, count = 1, over: Partial<CarriedItemOptions> = {}, place: Partial<CarriedPlace> = {}, useOnItself?: typeof useCoins) {
  const sent: unknown[] = [];
  const log = (kind: string) => (...args: unknown[]) => [kind, ...args];
  const actions = { useOnItself, buildUseItem: log('use'), buildUseItemWith: log('with'), buildMoveThing: log('move'), buildLookAt: log('look'), buildRotateItem: log('rotate') };
  const client = { send: (packet: unknown) => sent.push(packet), getProtocol: () => ({ actions }) } as unknown as GameClient;
  const armUseWith = vi.fn(), useOnSelf = vi.fn();
  const { menu, use, look } = carriedItemMenu(client, {
    nameOf: item => names.get(item) ?? null, needsTarget: item => [POTION, RUNE, ROPE, UNNAMED].includes(item),
    isContainer: item => item === BAG, wornIn: item => item === SWORD ? 6 : item === BAG ? 3 : null, useVerb: item => item === FOOD ? 'Eat' : null,
    armUseWith, useOnSelf, armTrade: vi.fn(), ...over,
  }, { position, thingId: id, stackPos: 2 }, count, {
    toBackpack: 'Loot', windowId: () => 4, isWorn: () => false, playerPosition: () => ({ x: 1, y: 2, z: 7 }), ...place,
  });
  const labels = menu.actions.map(action => action.label);
  return { title: menu.title, labels, sent, armUseWith, useOnSelf, use, look, choose: (label: string) => menu.actions.find(action => action.label === label)!.onSelect() };
}

it('names the item, and what it certainly is where there are no names', () => {
  expect(setup(POTION).title).toBe('Strong health potion');
  const nameOf = () => null;
  expect([FOOD, BAG, SWORD].map(id => setup(id, 1, { nameOf }).title)).toEqual(['Food', 'Bag', 'Item']);
});

it('puts what is done most often first and Look last', () => {
  expect(setup(SWORD).labels).toEqual(['Wear', 'Loot', 'Use with…', 'Drop', 'Trade with…', 'Look']);
  expect(setup(POTION).labels).toEqual(['Use on yourself', 'Use with…', 'Loot', 'Drop', 'Trade with…', 'Look']);
  expect(setup(FOOD).labels).toEqual(['Eat', 'Loot', 'Use with…', 'Drop', 'Trade with…', 'Look']);
  expect(setup(BAG, 1, { isRotatable: () => true }).labels).toEqual(['Open', 'Wear', 'Loot', 'Drop', 'Trade with…', 'Rotate', 'Look']);
});

it('wears the whole pile in the slot the game files name', () => {
  const t = setup(SWORD, 38);
  t.choose('Wear');
  expect(t.sent).toEqual([['move', position, SWORD, 2, slot(6), 38]]);
});

it('decides where to wear it when Wear is chosen, and sends nothing when it can no longer be worn', () => {
  const wornIn = vi.fn((): number | null => 5), t = setup(ROPE, 7, { wornIn });
  wornIn.mockReturnValue(10); // The quiver came off while the menu was open.
  t.choose('Wear');
  expect(t.sent).toEqual([['move', position, ROPE, 2, slot(10), 7]]);
  wornIn.mockReturnValue(null);
  t.choose('Wear');
  expect(t.sent).toHaveLength(1);
});

it('offers no Wear for what is not worn, is worn already, or would go into the worn backpack', () => {
  expect(setup(ROPE).labels).not.toContain('Wear');
  expect(setup(SWORD, 1, {}, { isWorn: undefined }).labels).not.toContain('Wear');
  expect(setup(BAG, 1, {}, { isWorn: worn => worn === 3 }).labels).not.toContain('Wear');
  // Another sword in the hand is no reason: the server changes the two.
  expect(setup(SWORD, 1, {}, { isWorn: () => true }).labels).toContain('Wear');
});

it('uses a potion on the player in one step, and still aims it with "Use with…"', () => {
  const t = setup(POTION);
  t.choose('Use on yourself');
  expect(t.useOnSelf).toHaveBeenCalledExactlyOnceWith({ position, thingId: POTION, stackPos: 2 });
  expect(t.armUseWith).not.toHaveBeenCalled();
  t.choose('Use with…');
  expect(t.armUseWith).toHaveBeenCalledExactlyOnceWith({ position, thingId: POTION, stackPos: 2 });
});

it('uses, aims, trades and turns it from where it lies when its turn comes', () => {
  const turn: Parameters<NonNullable<CarriedPlace['use']>>[0][] = [], armTrade = vi.fn(), now = { position: slot(65), thingId: POTION, stackPos: 0 };
  const t = setup(POTION, 1, { armTrade, isRotatable: () => true, useVerb: () => 'Use' }, { use: run => { turn.push(run); } });
  const calls = () => [t.useOnSelf, t.armUseWith, armTrade].map(call => call.mock.calls);
  for (const label of ['Use on yourself', 'Use with…', 'Trade with…', 'Rotate']) t.choose(label);
  expect([...calls(), t.sent]).toEqual([[], [], [], []]);
  for (const run of turn) run(now);
  expect([...calls(), t.sent]).toEqual([[[now]], [[now]], [[now]], [['rotate', now.position, POTION, 0]]]);
});

it('never offers an attack rune, a tool or an item without a name on the player, wherever it lies', () => {
  for (const id of [RUNE, ROPE, UNNAMED]) {
    for (const place of [{}, { isWorn: undefined, playerPosition: undefined }]) {
      const { labels } = setup(id, 1, {}, place);
      expect(labels.slice(0, 2)).toEqual(['Use with…', 'Loot']);
      expect(labels).not.toContain('Use on yourself');
    }
  }
});

it('asks for a window only when the player opens the bag, and sends nothing without one', () => {
  const windowId = vi.fn((): number | null => 4), t = setup(BAG, 1, {}, { windowId });
  expect(windowId).not.toHaveBeenCalled();
  t.choose('Open');
  windowId.mockReturnValue(null);
  t.choose('Open');
  expect(t.sent).toEqual([['use', position, BAG, 2, 4]]);
});

it('changes coins by using them on themselves where the server wants that', () => {
  const change = (id: number, count: number, useOnItself?: typeof useCoins) => {
    const t = setup(id, count, {}, {}, useOnItself);
    if (t.labels[0] !== 'Loot') t.choose(t.labels[0]);
    return { label: t.labels[0], sent: t.sent };
  };
  expect(change(3031, 100, useCoins)).toEqual({ label: 'Change to platinum', sent: [['with', position, 3031, 2, position, 3031, 2]] });
  expect(change(3035, 100, useCoins).label).toBe('Change to crystal');
  expect(change(3035, 5, useCoins).label).toBe('Change 1 to 100 gold');
  // The server refuses every use of a few gold coins: the menu offers none.
  expect(setup(3031, 99, {}, {}, useCoins).labels.filter(label => label.includes('Use'))).toEqual([]);
  // Every other item, and coins on every other server, the ordinary way.
  expect(change(3492, 100, useCoins)).toEqual({ label: 'Use', sent: [['use', position, 3492, 2, 0]] });
  expect(change(3031, 100)).toEqual({ label: 'Use', sent: [['use', position, 3031, 2, 0]] });
});

const open = () => true;
const bags = () => [{ id: 0, name: 'Backpack', here: true, open }, { id: 1, name: 'Locker', here: false, open }];
it('moves an item to another open bag or the depot', () => {
  const t = setup(SWORD, 1, {}, { toBackpack: null, bags });
  expect(t.labels).toEqual(['Wear', 'Move to Locker', 'Use with…', 'Drop', 'Trade with…', 'Look']);
  t.choose('Move to Locker');
  // 255 is "wherever there is room".
  expect(t.sent).toEqual([['move', position, SWORD, 2, { x: 0xffff, y: 0x41, z: 255 }, 1]]);
});

it('moves nothing into a window that has become another bag', () => {
  const t = setup(SWORD, 1, {}, { bags: () => bags().map(bag => ({ ...bag, open: () => false })) });
  t.choose('Move to Locker');
  expect(t.sent).toEqual([]);
});

it('splits a pile: first how many, then where to', () => {
  const show = vi.fn();
  const t = setup(FOOD, 50, {}, { toBackpack: 'To backpack', bags, show });
  t.choose('Only a part…');
  expect(t.sent).toEqual([]);
  const part = show.mock.lastCall![0];
  expect(part).toMatchObject({ title: 'Ham', amount: { value: 25, max: 49 } });
  expect(part.actions.map((action: { label: string }) => action.label)).toEqual(['To backpack', 'Move to Locker', 'A pile of its own, here', 'Drop']);
  part.amount.changed(7);
  for (const { onSelect } of part.actions) onSelect();
  const from = ['move', position, FOOD, 2];
  expect(t.sent).toEqual([[...from, slot(3), 7], [...from, { x: 0xffff, y: 0x41, z: 255 }, 7], [...from, { x: 0xffff, y: 0x40, z: 255 }, 7], [...from, { x: 1, y: 2, z: 7 }, 7]]);
  expect(setup(FOOD, 1, {}, { show }).labels).not.toContain('Only a part…');
});

it('offers the list action just before Look for both bag contents and equipment', () => {
  const toggle = vi.fn();
  const lootAction = (id: number) => ({ label: 'Never loot this', onSelect: () => toggle(id) });
  for (const isWorn of [() => false, undefined]) {
    const t = setup(SWORD, 1, { lootAction }, { isWorn });
    expect(t.labels.slice(-2)).toEqual(['Never loot this', 'Look']);
    t.choose('Never loot this');
    expect(toggle).toHaveBeenCalledWith(SWORD);
    expect(t.sent).toEqual([]);
  }
});
