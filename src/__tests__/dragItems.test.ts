// @vitest-environment happy-dom
import type { Application } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatAttr, ThingCategory, type DatFile, type ThingType } from '../lib/dat';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { bindContainers } from '../lib/jamera/containerBinding';
import { bindDragItems } from '../lib/jamera/dragItems';
import { bindInteractions } from '../lib/jamera/interactions';
import { bindInventory } from '../lib/jamera/inventoryBinding';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import type { MapCreature, MapTile, MapTileItem } from '../lib/net/common/types';

const GROUND = 100, BODY = 101, BAG = 200, SWORD = 300, VIAL = 301, GOLD = 302, HAND = 6, BACKPACK = 3;
const TOP = 102, WALL = 103;
const kinds = new Map<number, [DatAttr, true | number][]>([[GROUND, [[DatAttr.Ground, 150]]], [BODY, [[DatAttr.Container, true]]], [TOP, [[DatAttr.OnTop, true]]],
  [WALL, [[DatAttr.NotMoveable, true], [DatAttr.NotWalkable, true]]], [BAG, [[DatAttr.Container, true]]], [SWORD, []],
  [VIAL, [[DatAttr.FluidContainer, true]]], [GOLD, [[DatAttr.Stackable, true], [DatAttr.Pickupable, true]]]]);
const datIndex = new Map([...kinds].map(([id, attrs]) => [id, { id, category: ThingCategory.Item, attrs: new Map(attrs) } as unknown as ThingType]));

const stops: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); setItemWireFlags({ items: [...datIndex.values()] } as unknown as DatFile); });
afterEach(() => { for (const stop of stops.splice(0)) stop(); vi.useRealTimers(); resetItemWireFlags(); document.body.replaceChildren(); });

/** A dead body in window 0, a bag in window 1 with a bag inside, a backpack and a sword worn, and two tiles of floor. */
function start(version = '760') {
  const protocol = resolveProtocolProfile(version).createGameProtocol(), dispatcher = new PacketDispatcher(), sent: number[][] = [];
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); } } as unknown as GameClient;
  const floor = (x: number, ...items: MapTileItem[]): MapTile => {
    const all = [{ id: GROUND }, ...items];
    return { x, y: 200, z: 7, things: all.map(item => ({ kind: 'item', item })), items: all, creatures: [] };
  };
  const tiles = new Map([[100, floor(100)], [101, floor(101, { id: GOLD, count: 7 })]]);
  const world = Object.assign(new GameWorld(protocol), { playerX: 100, playerY: 200, playerZ: 7, getTile: (x: number, y: number) => y === 200 ? tiles.get(x) : undefined });
  world.setDatIndex(datIndex);
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const onCannotThrow = vi.fn();
  const interactions = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application, datIndex, { onCannotThrow, moveableIds: new Set([BAG, SWORD, VIAL, GOLD]) });
  const onRefused = vi.fn(), onLost = vi.fn(), inventory = bindInventory(client, document.body, { move: (item, send) => bags.move(item, send) });
  const bags = bindContainers(client, document.body, { worn: () => inventory.items, isBody: id => id === BODY, onLost, useVerb: () => 'Use' });
  inventory.subscribeItems(() => bags.followMoves());
  const { destroy: stop } = bindDragItems(client, { bags, worn: () => inventory.items, floor: () => interactions, isBag: id => id === BAG, onRefused, onLost });
  stops.push(stop, () => interactions.destroy(), () => bags.destroy(), () => inventory.destroy());
  const say = (...bytes: number[]) => { dispatcher.dispatch(new InputPacket(new Uint8Array(bytes).buffer)); };
  /** A message that says nothing about any of this. */
  const news = () => { dispatcher.on(0xfe, () => {}); say(0xfe); vi.advanceTimersByTime(50); };
  const { manager } = bags, window = { capacity: 8, hasParent: false };
  manager.open({ ...window, containerId: 0, containerItemId: BODY, name: 'Dead Rat', items: [{ id: SWORD }, { id: VIAL, count: 7 }] });
  manager.open({ ...window, containerId: 1, containerItemId: BAG, name: 'Bag', items: [{ id: GOLD, count: 60 }, { id: BAG }, { id: SWORD }] });
  inventory.show();
  const wear = (slot: number, id: number) => { say(0x78, slot, id & 255, id >> 8); };
  wear(BACKPACK, BAG); wear(HAND, SWORD);
  type Spot = [Element, number, number];
  const cell = (id: number, slot: number): Spot => [document.querySelectorAll(`[data-container-id="${id}"] .cell`)[slot], 10, 10];
  const worn = (slot: number): Spot => [document.querySelector(`.inventory-pane [data-place="${slot}"]`)!, 700, 10];
  const tile = (x: number): Spot => [canvas, 400 + (x - 100) * 32, 300];
  const mouse = (type: string, [el, clientX, clientY]: Spot, init: PointerEventInit = {}) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY, ...init }));
  const grab = (from: Spot) => { mouse('pointerdown', from); mouse('pointermove', [document.body, 300, 100]); };
  const drop = (to: Spot, keys: PointerEventInit = ASK) => { mouse('pointermove', to); mouse('pointerup', to, keys); vi.advanceTimersByTime(1); };
  const drag = (from: Spot, to: Spot, keys?: PointerEventInit) => { grab(from); drop(to, keys); };
  /** Something new comes into an open bag, in front of all that lies there. */
  const comes = (window: number, id: number, ...count: number[]) => { say(0x70, window, id & 255, id >> 8, ...count); };
  return { world, onCannotThrow, protocol, sent, manager, bags, comes, interactions, tiles, floor, canvas, cell, worn, tile, mouse, grab, drop, drag, say, news, wear, onRefused, onLost, stop };
}
const at = (x: number, y: number, z: number) => [x & 255, x >> 8, y & 255, y >> 8, z];
const inBag = (id: number, slot: number) => at(0xffff, 0x40 | id, slot), onYou = (slot: number) => at(0xffff, slot, 0), onFloor = (x: number) => at(x, 200, 7);
const move = (from: number[], id: number, stack: number, to: number[], count: number) => [0x78, ...from, id & 255, id >> 8, stack, ...to, count];
const enter = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
const question = () => document.querySelector('.action-sheet output')?.textContent;
const ALL = {}, ONE = { shiftKey: true }, ASK = { ctrlKey: true }, ANY = 255;

it('drops on the field even when the only visible place holds another bag', () => {
  const t = start('860');
  t.manager.open({ containerId: 15, containerItemId: BAG, name: 'field', field: true, capacity: 30, hasParent: false, items: [{ id: BAG }] });
  t.drag(t.worn(HAND), t.cell(15, 0));
  expect(t.sent).toEqual([move(onYou(HAND), SWORD, HAND, inBag(15, ANY), 1)]);
});

describe.each(['760', '860', '860-canary'])('drags with the mouse, %s', version => {
  type Game = ReturnType<typeof start>;
  type Place = { spot(game: Game): Parameters<Game['drag']>[0]; wire: number[] };
  const from: Record<string, Place & { id: number; stack: number; count: number }> = {
    'a bag': { spot: game => game.cell(1, 2), wire: inBag(1, 2), id: SWORD, stack: 2, count: 1 },
    'a body': { spot: game => game.cell(0, 1), wire: inBag(0, 1), id: VIAL, stack: 1, count: 1 }, // Not the number of its fluid.
    'the player': { spot: game => game.worn(HAND), wire: onYou(HAND), id: SWORD, stack: HAND, count: 1 },
    'the floor': { spot: game => game.tile(101), wire: onFloor(101), id: GOLD, stack: 1, count: 7 },
  };
  const to: Record<string, Place> = {
    'a free place in a bag': { spot: game => game.cell(1, 6), wire: inBag(1, ANY) },
    'a pile in a bag': { spot: game => game.cell(1, 0), wire: inBag(1, 0) },
    'a bag inside a bag': { spot: game => game.cell(1, 1), wire: inBag(1, 1) },
    'a body': { spot: game => game.cell(0, 5), wire: inBag(0, ANY) },
    'a free slot of the player': { spot: game => game.worn(5), wire: onYou(5) },
    'the worn backpack': { spot: game => game.worn(BACKPACK), wire: onYou(BACKPACK) },
    'the floor': { spot: game => game.tile(100), wire: onFloor(100) },
  };
  it.each(Object.keys(from).flatMap(a => Object.keys(to).map(b => [a, b])))('from %s to %s', (a, b) => {
    const game = start(version), { spot, wire, id, stack, count } = from[a];
    game.drag(spot(game), to[b].spot(game), ALL);
    expect(game.sent).toEqual([move(wire, id, stack, to[b].wire, count)]);
    expect([game.onLost, game.onRefused].map(mock => mock.mock.calls.length)).toEqual([0, 0]);
  });
});

it('asks how many of a pile, and sends the number that stands there', () => {
  const { sent, drag, cell, tile } = start();
  drag(cell(1, 0), tile(100));
  expect([sent, question()]).toEqual([[], '60']);
  document.querySelector<HTMLElement>('[aria-label="One less"]')!.click();
  enter();
  expect(sent).toEqual([move(inBag(1, 0), GOLD, 0, onFloor(100), 59)]);
});

it('moves one with Shift, and none when the question is closed', () => {
  const { sent, drag, cell, tile, stop } = start();
  drag(cell(1, 0), tile(100));
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  drag(cell(1, 0), tile(100));
  stop(); // The character leaves the game.
  enter();
  expect([sent, question()]).toEqual([[], undefined]);
  const other = start();
  other.drag(other.cell(1, 0), other.tile(100), ONE);
  expect(other.sent).toEqual([move(inBag(1, 0), GOLD, 0, onFloor(100), 1)]);
});

it('says that it cannot go where nothing can lie, and nothing when it is put back', () => {
  const { sent, drag, cell, tile, onRefused, onLost } = start();
  const between: Parameters<typeof drag>[1] = [document.querySelector('[data-container-id="1"] .head')!, 20, 20];
  drag(cell(1, 2), between);
  drag(cell(1, 2), [document.body, 300, 100]);
  drag(cell(1, 2), tile(103)); // The black.
  expect(onRefused).toHaveBeenCalledTimes(3);
  drag(cell(1, 2), cell(1, 2));
  drag(tile(101), tile(101));
  expect([onRefused.mock.calls.length, onLost.mock.calls.length, sent]).toEqual([3, 0, []]);
});

it('goes with the thing when its bag changes, and leaves alone what is gone or changed', () => {
  const { sent, manager, grab, drop, cell, tile, onLost } = start();
  grab(cell(1, 2));
  manager.addItem(1, { id: SWORD }); // The same kind, now in front.
  drop(tile(100));
  expect(sent).toEqual([move(inBag(1, 3), SWORD, 3, onFloor(100), 1)]);
  manager.removeItem(1, 3);
  vi.advanceTimersByTime(50);
  grab(cell(1, 1));
  manager.updateItem(1, 1, { id: GOLD, count: 59 });
  drop(tile(100), ALL);
  grab(cell(1, 0));
  manager.removeItem(1, 0);
  drop(tile(100));
  expect(sent).toHaveLength(1);
  expect(onLost).toHaveBeenCalledTimes(2);
});

it.each<[string, (game: ReturnType<typeof start>) => void]>([
  ['is gone', ({ tiles, floor }) => { tiles.set(101, floor(101)); }],
  ['is another pile of the same size', ({ tiles, floor }) => { tiles.set(101, floor(101, { id: GOLD, count: 7 })); }],
  ['lies under something', ({ tiles }) => { tiles.get(101)!.things.splice(1, 0, { kind: 'item', item: { id: SWORD } }); }],
])('takes nothing from the floor that %s, while it is dragged or while the question stands there', (_, change) => {
  for (const late of [false, true]) {
    const game = start(), { grab, drop, cell, tile, sent, onLost } = game;
    grab(tile(101));
    if (!late) change(game);
    drop(cell(1, 6));
    expect(question()).toBe(late ? '7' : undefined);
    if (late) { change(game); enter(); }
    expect(sent).toEqual([]);
    expect(onLost).toHaveBeenCalledOnce();
  }
});

it.each<[string, number, (game: ReturnType<typeof start>) => void]>([
  ['the bag is closed', 6, ({ manager }) => manager.close(1)],
  ['the bag is being closed', 6, () => document.querySelector<HTMLElement>('[data-container-id="1"] [aria-label="Close"]')!.click()],
  ['another bag has its window', 6, ({ manager }) => manager.open({ containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 8, hasParent: false, items: [] })],
  ['the bag inside is gone', 1, ({ manager }) => manager.removeItem(1, 1)],
])('sends nothing when %s while the question stands there', (_, slot, change) => {
  const game = start(), { drag, cell, tile, sent, onLost } = game;
  drag(tile(101), cell(1, slot));
  change(game);
  sent.splice(0);
  enter();
  expect(sent).toEqual([]);
  expect(onLost).toHaveBeenCalledOnce();
});

it('puts it into the bag that was meant, also when that one has moved up', () => {
  const { drag, cell, tile, manager, sent } = start();
  drag(tile(101), cell(1, 1));
  manager.removeItem(1, 0);
  enter();
  expect(sent).toEqual([move(onFloor(101), GOLD, 1, inBag(1, 0), 7)]);
});

it('takes nothing out of a bag and puts nothing in while another one is on its way to its window, also when that looks the same', () => {
  const { bags, manager, cell, tile, grab, drop, drag, sent, onLost } = start();
  const look = { containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 8, hasParent: false, items: [{ id: GOLD, count: 60 }, { id: BAG }, { id: SWORD }] };
  const none = () => {
    onLost.mockClear();
    drag(cell(1, 1), tile(100));
    drag(tile(101), cell(1, 6), ALL);
    expect([sent, onLost.mock.calls.length]).toEqual([[], 2]);
  };
  grab(cell(1, 2));
  manager.awaitOther(1); // Up with the controller, twice.
  manager.awaitOther(1);
  drop(tile(100));
  none();
  manager.open(look, true); // Described again after a move, by a server that does so.
  none();
  manager.open(look); // The first answer.
  none();
  manager.open(look);
  drag(cell(1, 2), tile(100));
  expect(sent).toEqual([move(inBag(1, 2), SWORD, 2, onFloor(100), 1)]);

  sent.splice(0);
  manager.removeItem(1, 2);
  vi.advanceTimersByTime(50);
  drag(tile(101), cell(1, 6)); // The question stands there.
  manager.awaitOther(1);
  enter();
  none();
  bags.refused(); // No other bag comes.
  drag(tile(101), cell(1, 6), ALL);
  expect(sent).toEqual([move(onFloor(101), GOLD, 1, inBag(1, ANY), 7)]);
});

it('puts nothing where something else is worn by now', () => {
  const { drag, tile, worn, wear, sent, onLost } = start();
  drag(tile(101), worn(HAND));
  wear(HAND, BAG);
  enter();
  expect(sent).toEqual([]);
  expect(onLost).toHaveBeenCalledOnce();
});

it('waits for the answer on the floor, and only that one, before the next thing goes', () => {
  const { drag, tile, cell, sent, news, tiles, floor, comes } = start();
  drag(tile(101), cell(1, 6), ALL);
  drag(cell(1, 2), tile(100));
  news();
  expect(sent).toHaveLength(1);
  tiles.set(101, floor(101, { id: GOLD, count: 7 })); // The tile was only described again.
  news();
  tiles.delete(101); // Out of view.
  news();
  expect(sent).toHaveLength(1);
  tiles.set(101, floor(101));
  news();
  expect(sent).toHaveLength(1);
  comes(1, GOLD, 7);
  vi.advanceTimersByTime(50);
  expect(sent.slice(1)).toEqual([move(inBag(1, 3), SWORD, 3, onFloor(100), 1)]);
});

it.each<[string, MapTileItem[]]>([['changes', [{ id: GOLD, count: 6 }]], ['takes', []]])('a pile on the floor that somebody else %s is not the answer: what was sent may still come', (_, left) => {
  const { drag, tile, cell, wear, sent, news, tiles, floor, comes, manager, onLost } = start();
  comes(1, GOLD, 5); // Before it was sent.
  drag(tile(101), cell(1, 7), ALL);
  drag(cell(1, 3), tile(100));
  comes(1, GOLD, 3); // Before it left the floor, so it was something else.
  news();
  tiles.set(101, floor(101, ...left));
  news();
  comes(0, GOLD, 4); // Somebody else put that into the body.
  comes(1, SWORD);
  manager.updateItem(1, 2, { id: GOLD, count: 1 });
  wear(5, BAG);
  vi.advanceTimersByTime(7000);
  expect(sent).toHaveLength(1);
  if (left.length) {
    comes(1, GOLD, 6);
    vi.advanceTimersByTime(50);
    expect(sent.slice(1)).toEqual([move(inBag(1, 6), SWORD, 6, onFloor(100), 1)]);
    return;
  }
  vi.advanceTimersByTime(1500);
  expect([sent.length, onLost.mock.calls.length]).toEqual([1, 1]); // Never answered: the rest stays where it is.
});

it('a pile that grows in a bag is an answer, one that shrinks is none', () => {
  const { drag, tile, cell, sent, say, tiles, floor } = start(), becomes = (count: number) => { say(0x71, 1, 0, GOLD & 255, GOLD >> 8, count); vi.advanceTimersByTime(50); };
  drag(tile(101), cell(1, 0), ALL);
  drag(cell(1, 2), tile(100));
  tiles.set(101, floor(101));
  becomes(59);
  expect(sent).toHaveLength(1);
  becomes(66);
  expect(sent).toHaveLength(2);
});

it.each([['a free one', 5, SWORD], ['one with the same kind of thing', HAND, SWORD]])('what comes to a slot of the player is an answer: %s', (_, slot, id) => {
  const { drag, tile, cell, worn, wear, sent, news, tiles, floor } = start();
  tiles.set(101, floor(101, { id }));
  drag(tile(101), worn(slot));
  drag(cell(1, 2), tile(100));
  tiles.set(101, floor(101));
  news();
  wear(8, BAG);
  vi.advanceTimersByTime(50);
  expect(sent).toHaveLength(1);
  wear(slot, id);
  vi.advanceTimersByTime(50);
  expect(sent).toHaveLength(2);
});

it('nothing is told of what goes into a closed bag, so the next one waits half a second', () => {
  const { drag, tile, cell, worn, sent, news, tiles, floor } = start();
  for (const to of [cell(1, 1), worn(BACKPACK)]) {
    sent.splice(0);
    tiles.set(101, floor(101, { id: GOLD, count: 7 }));
    drag(tile(101), to, ALL);
    drag(cell(0, 0), tile(100));
    tiles.set(101, floor(101));
    news();
    vi.advanceTimersByTime(400);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(8000); // The second one gets no answer.
  }
});

it('from floor to floor it only has to leave its tile', () => {
  const { drag, tile, cell, sent, news, tiles, floor } = start();
  drag(tile(101), tile(100), ALL);
  drag(cell(1, 2), tile(100));
  tiles.set(101, floor(101));
  news();
  expect(sent).toHaveLength(2);
});

it('one of two equal things has left a tile that is described again', () => {
  const { drag, tile, cell, sent, news, tiles, floor, comes } = start();
  tiles.set(101, floor(101, { id: SWORD }, { id: SWORD }));
  drag(tile(101), cell(1, 6));
  drag(cell(0, 0), tile(100));
  tiles.set(101, floor(101, { id: SWORD }, { id: SWORD }));
  news();
  comes(1, SWORD); // Something else: both still lie there.
  news();
  expect(sent).toHaveLength(1);
  tiles.set(101, floor(101, { id: SWORD }));
  news();
  expect(sent).toHaveLength(1); // Maybe somebody else took it.
  comes(1, SWORD);
  vi.advanceTimersByTime(50);
  expect(sent).toHaveLength(2);
});

it('a refusal of a move says nothing about the bag that is on its way to a window', () => {
  const { bags, manager, drag, cell, tile, sent } = start();
  drag(cell(0, 0), tile(100));
  manager.awaitOther(1);
  bags.refused(); // The move.
  drag(cell(1, 2), tile(100));
  expect(sent).toHaveLength(1);
  bags.refused(); // Up.
  drag(cell(1, 2), tile(100));
  expect(sent).toHaveLength(2);
});

it('with all windows in use, the one that another bag gets is no longer the one before', () => {
  const { manager, drag, cell, tile, sent, onLost } = start();
  const bag = (containerId: number) => ({ containerId, containerItemId: BAG, name: 'Bag', capacity: 8, hasParent: false, items: [{ id: SWORD }] });
  for (let id = 0; id < 16; id++) manager.open(bag(id));
  expect(manager.nextFreeId()).toBe(0);
  drag(cell(0, 0), tile(100));
  expect([sent, onLost.mock.calls.length]).toEqual([[], 1]);
  manager.open(bag(0));
  drag(cell(0, 0), tile(100));
  expect(sent).toEqual([move(inBag(0, 0), SWORD, 0, onFloor(100), 1)]);
});

it('a change on the floor does not end the wait after a use', () => {
  const { drag, tile, cell, sent, news, tiles, manager } = start();
  drag(tile(101), tile(100), ALL);
  document.querySelectorAll<HTMLElement>('[data-container-id="1"] .cell')[2].click();
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Use')!.click();
  drag(cell(0, 0), tile(100));
  tiles.get(101)!.things.pop(); tiles.get(101)!.items.pop();
  news();
  expect(sent.map(packet => packet[0])).toEqual([0x78, 0x82]);
  manager.removeItem(1, 2); // Used up.
  vi.advanceTimersByTime(50);
  expect(sent.map(packet => packet[0])).toEqual([0x78, 0x82, 0x78]);
});

it('is no click, look, use or step, and Escape or the right button calls it off', () => {
  const { grab, drop, mouse, cell, tile, canvas, sent, onRefused, onLost } = start();
  const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: 400, clientY: 300 }));
  const off: (() => void)[] = [
    () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    () => mouse('pointermove', tile(100), { button: 2, buttons: 3 }),
  ];
  for (const from of [() => cell(0, 0), () => tile(101)]) for (const end of off) for (const keys of [{}, ONE, ALL]) {
    grab(from());
    end();
    mouse('pointerup', from(), keys);
    from()[0].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 400, clientY: 300, ...keys }));
    from()[0].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 2, clientX: 400, clientY: 300, ...keys }));
    click(from()[0]);
    vi.advanceTimersByTime(600);
  }
  expect([sent, onRefused.mock.calls, onLost.mock.calls]).toEqual([[], [], []]);
  expect(document.querySelector('.action-sheet,.world-item-drag,.world-item-drop,.item-drop-cell')).toBeNull();
  grab(tile(101));
  mouse('pointermove', tile(100));
  mouse('pointerup', tile(100), ALL);
  click(canvas);
  expect(sent).toEqual([move(onFloor(101), GOLD, 1, onFloor(100), 7)]); // And no step.
  drop(tile(100));
});

it('marks where it would go: a place in a window, or a tile', () => {
  const { grab, mouse, cell, tile } = start();
  grab(cell(1, 2));
  mouse('pointermove', cell(1, 1));
  expect(document.querySelector('.item-drop-cell')).toBe(cell(1, 1)[0]);
  mouse('pointermove', tile(101));
  expect(document.querySelector('.item-drop-cell')).toBeNull();
  expect(document.querySelector<HTMLElement>('.world-item-drop')?.dataset.position).toBe('101,200,7');
  mouse('pointermove', tile(103));
  expect(document.querySelector('.world-item-drop')).toBeNull();
});

it('drags nothing while something waits for a target', () => {
  const { interactions, drag, cell, tile, sent } = start();
  interactions.armMove(interactions.floorItem({ x: 101, y: 200, z: 7 })!);
  drag(cell(1, 2), tile(100));
  drag(tile(101), cell(1, 6));
  expect([sent, question()]).toEqual([[], undefined]);
});

it('a finger drags nothing out of a bag, and however long the left button is held first, it drags and opens no menu', () => {
  const { cell, tile, mouse, sent } = start(), finger = { pointerType: 'touch', pointerId: 5, isPrimary: true };
  mouse('pointerdown', cell(1, 2), finger); mouse('pointermove', tile(100), finger); mouse('pointerup', tile(100), finger);
  expect(sent).toEqual([]);
  mouse('pointerdown', cell(1, 2), { isPrimary: true });
  vi.advanceTimersByTime(700);
  expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  mouse('pointermove', [document.body, 300, 100]); mouse('pointermove', tile(100)); mouse('pointerup', tile(100));
  vi.advanceTimersByTime(1);
  expect(sent).toEqual([move(inBag(1, 2), SWORD, 2, onFloor(100), 1)]);
});

describe('a finger', () => {
  const finger = (type: string, [el, clientX, clientY]: [Element, number, number], pointerId = 7) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId, clientX, clientY }));
  const small = () => document.querySelector('.container-pane')!.classList.add('small');

  it('drags out of a small window, whatever the other thumb does', () => {
    const { sent, cell } = start();
    small();
    finger('pointerdown', cell(1, 2));
    finger('pointermove', [document.body, 300, 100]);
    finger('pointerdown', [document.body, 20, 500], 8);
    finger('pointerup', [document.body, 20, 500], 8);
    finger('pointermove', cell(0, 5));
    finger('pointerup', cell(0, 5));
    expect(sent).toEqual([move(inBag(1, 2), SWORD, 2, inBag(0, ANY), 1)]);
  });

  it('drags with the next first finger when nothing was heard of the last one', () => {
    const { sent, cell } = start();
    small();
    finger('pointerdown', cell(1, 1));
    finger('pointermove', [document.body, 300, 100]);
    cell(1, 2)[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 9, isPrimary: true, clientX: 10, clientY: 10 }));
    finger('pointermove', cell(0, 5), 9);
    finger('pointermove', [document.body, 300, 100], 9);
    finger('pointerup', cell(0, 5), 9);
    expect(sent).toEqual([move(inBag(1, 2), SWORD, 2, inBag(0, ANY), 1)]);
  });

  it('drags nothing out of the windows of a computer', () => {
    const { sent, cell } = start();
    finger('pointerdown', cell(1, 2));
    finger('pointermove', cell(0, 5));
    finger('pointerup', cell(0, 5));
    expect(sent).toEqual([]);
  });

  it('leaves a thing alone whose menu is open', () => {
    const { sent, cell } = start();
    small();
    finger('pointerdown', cell(1, 2));
    document.body.appendChild(document.createElement('div')).className = 'action-sheet';
    finger('pointermove', cell(0, 5));
    finger('pointerup', cell(0, 5));
    expect(sent).toEqual([]);
  });
});

function withCreature(version = '760') {
  const game = start(version), { world, tiles, floor } = game;
  const rat = { id: 42, name: 'Rat', x: 101, y: 200, z: 7, health: 100 } as WorldCreature;
  const creature = { id: rat.id } as MapCreature;
  vi.spyOn(world, 'getCreature').mockImplementation(id => id === rat.id ? rat : undefined);
  const source = floor(101, { id: TOP });
  source.things.push({ kind: 'creature', creature });
  source.creatures.push(creature);
  tiles.set(101, source);
  return { ...game, rat, source };
}

it.each(['760', '761', '860', '860-canary'])('pushes at the current wire stack position without waiting for a bag move, %s', version => {
  const { sent, cell, tile, drag, grab, drop, source } = withCreature(version);
  drag(cell(1, 2), cell(0, 5), ALL);
  grab(tile(101));
  expect(document.querySelector('.world-item-drag')).toBeNull();
  expect(document.documentElement.classList.contains('push-dragging')).toBe(true);
  source.things.splice(2, 0, { kind: 'creature', creature: { id: 23 } as MapCreature });
  drop(tile(100));
  expect(sent).toEqual([move(inBag(1, 2), SWORD, 2, inBag(0, ANY), 1),
    [0x78, ...onFloor(101), 0x63, 0, 3, ...onFloor(100), 1]]);
  expect(document.documentElement.classList.contains('push-dragging')).toBe(false);
  expect(document.querySelector('.push-pending')).not.toBeNull();
});

it('takes the top movable thing below a creature, including an uncarryable body absent from the OTB', () => {
  const { interactions, sent, tile, drag, source } = withCreature();
  for (const id of [BODY, SWORD]) {
    const item = { id };
    source.things.push({ kind: 'item', item });
    source.items.push(item);
  }
  expect(interactions.describeTile(source)).toMatchObject({ canPickUp: false, canMove: true });
  drag(tile(101), tile(100), ALL);
  expect(sent).toEqual([move(onFloor(101), BODY, 3, onFloor(100), 1)]);
});

it('takes the creature when a fixed thing lies on what is loose, as the server does', () => {
  const { interactions, sent, tile, drag, source } = withCreature();
  for (const id of [WALL, SWORD]) {
    const item = { id };
    source.things.push({ kind: 'item', item });
    source.items.push(item);
  }
  expect(interactions.floorItem({ x: 101, y: 200, z: 7 })).toBeNull();
  drag(tile(101), tile(100));
  expect(sent).toEqual([move(onFloor(101), 0x63, 2, onFloor(100), 1)]);
});

it('does nothing on the same tile, on yourself, or when the grabbed creature walked away', () => {
  const { sent, world, rat, tile, drag, grab, drop, onLost } = withCreature();
  drag(tile(101), tile(101));
  grab(tile(101));
  rat.x++;
  drop(tile(100));
  expect(onLost).toHaveBeenCalledOnce();
  rat.x--;
  world.playerCreatureId = rat.id;
  drag(tile(101), tile(100));
  expect(sent).toEqual([]);
});

it('leaves a distant destination to the server for a creature, but checks walls and missing ground for things', () => {
  const { sent, tiles, floor, drag, tile, onCannotThrow, interactions } = withCreature();
  drag(tile(101), tile(104));
  expect(sent).toEqual([move(onFloor(101), 0x63, 2, onFloor(104), 1)]);
  tiles.set(101, floor(101, { id: BODY }));
  tiles.set(100, floor(100, { id: WALL }));
  drag(tile(101), tile(100), ALL);
  drag(tile(101), tile(103), ALL);
  interactions.moveFloorItem(interactions.floorItem({ x: 101, y: 200, z: 7 })!, { x: 100, y: 200, z: 7 });
  expect(onCannotThrow).toHaveBeenCalledTimes(3);
  expect(sent).toHaveLength(1);
});

it('waits until the player gets beside the creature before counting three seconds', () => {
  const { world, tile, drag, interactions, rat } = withCreature();
  const mark = () => document.querySelector('.push-pending');
  world.playerX = 97;
  drag(tile(104), tile(103));
  vi.advanceTimersByTime(5000);
  expect(mark()).not.toBeNull();
  world.playerX = 100;
  vi.advanceTimersByTime(2999);
  expect(mark()).not.toBeNull();
  vi.advanceTimersByTime(101);
  expect(mark()).toBeNull();
  drag(tile(101), tile(100));
  expect(mark()).not.toBeNull();
  interactions.pushes.end();
  expect(mark()).toBeNull();
  drag(tile(101), tile(100));
  vi.advanceTimersByTime(2000);
  drag(tile(101), tile(100));
  vi.advanceTimersByTime(1500);
  expect(document.querySelectorAll('.push-pending')).toHaveLength(1);
  rat.x++;
  vi.advanceTimersByTime(100);
  expect(mark()).toBeNull();
});
