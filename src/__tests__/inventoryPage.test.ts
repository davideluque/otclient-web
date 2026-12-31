// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { GameWorld } from '../lib/GameWorld';
import { DatAttr } from '../lib/dat';
import { mountController } from '../lib/gamepad/runtime';
import { bindInventory } from '../lib/jamera/inventoryBinding';
import { createGameMessageOverlay } from '../lib/jamera/gameMessageOverlay';
import { bindContainers } from '../lib/jamera/containerBinding';
import { bindInteractions, type ThingRef } from '../lib/jamera/interactions';
import { carriedThings } from '../lib/jamera/carriedThings';
import { resolveProtocolProfile } from '../lib/net/createProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import { createKeyboard } from '../lib/keyboard';
import { takesKeys } from '../lib/typing';
import { closeLastPane, paneSlot } from '../lib/openPanes';
import { rememberWindow, wasOpen } from '../lib/openWindows';

const PACK = 100, BAG = 101, FOOD = 102, HAT = 103, PILE = 104, POTION = 105, BODY = 106, ROPE = 107;
const MOVE = 0x78, USE = 0x82, WITH = 0x83, CLOSE = 0x87, UP = 0x88;
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const page = () => el('.inventory-page');
const press = (selector: string) => el('.inventory-page ' + selector).click();
const cell = (slot: number, bag = 0) => '[data-place="' + bag + ':' + slot + '"]';
const hold = (selector: string) => {
  const button = el('.inventory-page ' + selector);
  button.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0 }));
  vi.advanceTimersByTime(600);
  (button.isConnected ? button : window).dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
};
/** The small windows from left to right, by their numbers. */
const windows = () => [...document.querySelectorAll<HTMLElement>('.container-pane.small .window')].map(win => win.dataset.containerId);
const action = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent?.startsWith(label))!;
function mouse(selector: string, init: MouseEventInit) {
  const box = el('.inventory-page ' + selector);
  box.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', ...init }));
  box.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', ...init }));
  box.dispatchEvent(new MouseEvent('mouseup', init));
}
function back() {
  history.replaceState(null, '');
  window.dispatchEvent(new Event('popstate'));
}
let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(history, 'back').mockImplementation(back);
  setItemWireFlags({ items: [{ id: PILE, attrs: new Map([[DatAttr.Stackable, true]]) }] });
});
afterEach(() => {
  stop();
  document.documentElement.classList.remove('phone-upright');
  vi.advanceTimersByTime(500);
  document.body.replaceChildren();
  resetItemWireFlags();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function start(active = true, controller = false) {
  const protocol = resolveProtocolProfile('760').createGameProtocol();
  const dispatcher = new PacketDispatcher(), sent: number[][] = [];
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); return true; },
  } as unknown as GameClient;
  const world = Object.assign(new GameWorld(protocol), { playerX: 100, playerY: 200, playerZ: 7 });
  world.registerHandlers(dispatcher);
  const position = { x: 100, y: 200, z: 7 };
  world.getTile = () => ({ ...position, things: [{ kind: 'item', item: { id: FOOD } }], items: [{ id: FOOD }], creatures: [] });
  const canvas = document.body.appendChild(document.createElement('canvas'));
  document.elementFromPoint = () => canvas;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const app = { canvas, screen: { width: 800, height: 600 } } as unknown as Application;
  const onPhone = { active, controller };
  let pad: ReturnType<typeof mountController> | undefined;
  function creature(id: number) {
    const creature = { id, ...position } as never;
    world.getCreature = () => creature;
    world.getTile = () => ({ ...position, things: [{ kind: 'creature', creature }], items: [], creatures: [creature] });
  }
  const kinds = {
    isContainer: (id: number) => id === BAG || id === PACK,
    needsTarget: (id: number) => id === POTION || id === ROPE,
    nameOf: (id: number) => id === POTION ? 'health potion' : null,
    useVerb: (id: number) => id === FOOD ? 'Eat' : null,
    wornIn: (id: number) => id === HAT ? 1 : null,
    useOnSelf(from: ThingRef) {
      interactions.armUseWith(from);
      interactions.useWithCreature(world.playerCreatureId);
    },
  };
  const inventory = bindInventory(client, document.body, {
    ...kinds, move: (item, send) => containers.move(item, send), use: (item, run) => containers.use(item, run),
    nextContainerId: worn => containers.manager.nextFreeId(false, worn),
  });
  const containers = bindContainers(client, document.body, {
    ...kinds, onPhone: () => onPhone.active, worn: () => inventory.items, isBody: id => id === BODY, playerPosition: () => position,
    onComputer: () => !onPhone.active && !onPhone.controller,
    smallWindows: () => inventory.smallWindows(),
  });
  const { manager } = containers;
  const interactions = bindInteractions(client, world, app, new Map([[FOOD, { id: FOOD, attrs: new Map() }]]) as never,
    { carried: () => carriedThings(manager, inventory.items) });
  inventory.usePage({
    containers, kinds, world, player: () => position, interactions: () => interactions,
    renderThumb: () => null, name: 'Knight', active: () => onPhone.active, controller: () => onPhone.controller || !!pad?.inventoryOpen,
  });
  inventory.subscribeItems(containers.followMoves);
  function openController() {
    pad = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), { beforeInventory: inventory.closePage });
    pad.bindInventory({
      ...kinds, client, containers: manager, equipment: inventory.items, subscribeEquipment: inventory.subscribeItems,
      player: () => position, renderThumb: () => null, capacity: () => null, isStackable: id => id === PILE, armUseWith: vi.fn(),
    }, { isBody: id => id === BODY, leaveOut: containers.leaveOut });
    pad.showInventory();
  }
  stop = () => { pad?.destroy(); inventory.destroy(); containers.destroy(); interactions.destroy(); };
  const says = (...bytes: number[]) => dispatcher.dispatch(new InputPacket(new Uint8Array(bytes).buffer));
  const open = (id: number, kind: number, items: number[], hasParent = false) => manager.open({
    containerId: id, containerItemId: kind, name: 'Bag', capacity: 20, hasParent,
    items: items.map(id => id === PILE ? { id, count: 87 } : { id }),
  });
  says(0x78, 3, PACK, 0);
  sent.length = 0;
  function show(...items: number[]) {
    inventory.show();
    open(0, PACK, items);
    vi.advanceTimersByTime(25);
    sent.length = 0;
  }
  function floor(...items: number[]) {
    const id = manager.nextFreeId(false, false, position)!;
    open(id, BAG, items);
    return id;
  }
  function target() {
    for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type,
      { pointerType: 'touch', pointerId: 1, clientX: 400, clientY: 300, bubbles: true }));
  }
  return { client, inventory, containers, interactions, manager, sent, show, open, floor, openController, says, target, world, onPhone, creature };
}

describe('windows left open on a computer', () => {
  afterEach(() => {
    rememberWindow('inventory', false);
    rememberWindow('backpack', false);
  });

  it('restores Inventory after a game, until the player closes it', () => {
    const first = start(false);
    first.inventory.toggle();
    stop();
    const next = start(false);
    expect(el('.inventory-pane').style.display).toBe('grid');
    el('[aria-label="Close inventory"]').click();
    expect(wasOpen('inventory')).toBe(false);
    next.inventory.toggle();
    expect(closeLastPane()).toBe(true);
    stop();
    start(false);
    expect(el('.inventory-pane').style.display).toBe('none');
  });

  it.each(['phone', 'controller'])('never brings up the %s page or uses the bag, even on redraw', mode => {
    rememberWindow('inventory', true);
    rememberWindow('backpack', true);
    const t = start(mode === 'phone', mode === 'controller');
    t.containers.closeLeftovers();
    t.inventory.redraw();
    vi.advanceTimersByTime(1000);
    expect(document.querySelector('.inventory-page,.inventory-screen,.inventory-pane.open')).toBeNull();
    expect(t.sent.some(packet => packet[0] === USE)).toBe(false);
    t.onPhone.controller = false;
    t.onPhone.active = true;
    t.inventory.redraw();
    expect(page()).toBeNull();
    t.inventory.toggle();
    t.inventory.toggle();
    expect(wasOpen('inventory')).toBe(true);
    expect(wasOpen('backpack')).toBe(true);
  });

  it('keeps a temporary inventory out of the next game when the layout changes', () => {
    const t = start();
    t.inventory.show();
    t.onPhone.active = false;
    t.inventory.redraw();
    expect(el('.inventory-pane').style.display).toBe('grid');
    expect(wasOpen('inventory')).toBe(false);
  });

  it('uses the backpack once after the old windows close, even if the slot arrives late', () => {
    const first = start(false);
    first.inventory.toggle();
    el('.inventory-pane [data-place="3"]').click();
    first.open(0, PACK, [BAG]);
    first.open(1, BAG, [], true);
    expect(wasOpen('backpack')).toBe(true);
    stop();

    const t = start(false), send = vi.spyOn(t.client, 'send');
    t.says(0x79, 3);
    t.containers.closeLeftovers();
    vi.advanceTimersByTime(1000);
    expect(t.sent).toEqual(Array.from({ length: 16 }, (_, id) => [CLOSE, id]));
    t.says(0x78, 3, PACK, 0);
    expect(send.mock.calls.at(-1)?.[1]).toBe(false);
    t.says(0x6f, 0); // A late answer to the cleanup.
    t.open(0, PACK, [BAG]);
    t.says(0x78, 3, PACK, 0);
    el('.container-pane [aria-label="Close"]').click();
    expect(wasOpen('backpack')).toBe(false);
    t.says(0x6f, 0);
    t.says(0x78, 3, PACK, 0);
    expect(t.sent.slice(16)).toEqual([[USE, 255, 255, 3, 0, 0, PACK, 0, 3, 0], [CLOSE, 0]]);
    stop();
    const last = start(false);
    last.containers.closeLeftovers();
    vi.advanceTimersByTime(1000);
    expect(last.sent.some(packet => packet[0] === USE)).toBe(false);
  });

  it('leaves a backpack the server sent alone and remembers its close button', () => {
    rememberWindow('backpack', true);
    const t = start(false);
    t.containers.closeLeftovers();
    t.open(12, PACK, []);
    vi.advanceTimersByTime(1000);
    expect(t.sent).not.toContainEqual([CLOSE, 12]);
    expect(t.sent.some(packet => packet[0] === USE)).toBe(false);
    el('.container-pane [aria-label="Close"]').click();
    expect(wasOpen('backpack')).toBe(false);
  });

  it.each(['waiting', 'open', 'closed', 'untouched'])('leaves a faster player alone when the bag is %s', state => {
    rememberWindow('backpack', true);
    const t = start(false);
    t.containers.closeLeftovers();
    if (state !== 'untouched') {
      t.manager.nextFreeId(false, true);
      if (state !== 'waiting') t.open(0, PACK, []);
      if (state === 'closed') t.containers.close(0);
    }
    expect(t.sent.some(packet => packet[0] === USE)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(t.sent.filter(packet => packet[0] === USE)).toHaveLength(state === 'untouched' ? 1 : 0);
  });
});

it('moves a running message into the upright page and back without restarting it', async () => {
  const t = start(), overlay = createGameMessageOverlay();
  document.documentElement.classList.add('phone-upright');
  overlay.show('infoDescription', 'Backpack received 5 of 114');
  const loot = el('.game-message-overlay .loot');
  vi.advanceTimersByTime(1000);
  t.show(FOOD);
  await Promise.resolve();
  expect(el('.inventory-page .inventory-messages .loot')).toBe(loot);
  expect(overlay.el.getAttribute('aria-live')).toBe('polite');
  expect(document.querySelectorAll('.loot')).toHaveLength(1);
  t.inventory.closePage();
  await Promise.resolve();
  expect(overlay.el.parentElement).toBe(document.body);
  expect(overlay.el.firstElementChild).toBe(loot);
  vi.advanceTimersByTime(1000);
  expect(overlay.el.childElementCount).toBe(0);
  overlay.destroy();
});

it('keeps focus and one live region as the phone turns and the message expires on the page', async () => {
  const t = start(), overlay = createGameMessageOverlay();
  t.show(FOOD);
  expect(overlay.el.parentElement).toBe(document.body);
  document.documentElement.classList.add('phone-upright');
  await Promise.resolve();
  const place = el('.inventory-messages');
  expect(place.firstElementChild).toBe(overlay.el);
  overlay.show('statusSmall', 'You are exhausted.');
  expect(document.activeElement).toBe(page());
  expect(place.querySelectorAll('[aria-live]')).toHaveLength(1);
  const answer = el('.inventory-messages .answer');
  document.documentElement.classList.remove('phone-upright');
  await Promise.resolve();
  expect(overlay.el.parentElement).toBe(document.body);
  document.documentElement.classList.add('phone-upright');
  await Promise.resolve();
  expect(place.querySelector('.answer')).toBe(answer);
  vi.advanceTimersByTime(2000);
  expect(overlay.el.childElementCount).toBe(0);
  overlay.destroy();
  expect(place.childElementCount).toBe(0);
});

it('opens the backpack once, replaces only the second bag, goes up and closes both, even if one arrives late', () => {
  const t = start();
  t.inventory.toggle();
  expect(t.inventory.visible).toBe(true);
  expect(page().querySelectorAll('.pack .cell')).toHaveLength(20);
  expect(t.sent).toEqual([[USE,255,255,3,0,0,PACK,0,3,0]]);
  t.open(0, PACK, [BAG]);
  press('[data-place="3"]');
  press(cell(0));
  expect(t.sent.slice(1)).toEqual([[USE,255,255,64,0,0,BAG,0,0,1]]);
  t.open(1, BAG, [BAG], true);
  expect(el('.selected').dataset.place).toBe('0:0');
  press(cell(0, 1));
  expect(t.sent.at(-1)).toEqual([USE,255,255,65,0,0,BAG,0,0,1]);
  t.open(1, BAG, [], true);
  press('.up');
  expect(t.sent.at(-1)).toEqual([UP,1]);
  t.open(1, BAG, [BAG], true);
  t.open(2, BAG, [FOOD]);
  expect(t.sent.at(-1)).toEqual([CLOSE,1]);
  expect(el('.other').dataset.containerId).toBe('2');
  expect(closeLastPane()).toBe(true);
  expect(t.sent.slice(-2)).toEqual([[CLOSE,0],[CLOSE,2]]);
  expect(page()).toBeNull();
  t.inventory.show();
  t.inventory.toggle();
  t.open(3, PACK, []);
  expect(t.sent.at(-1)).toEqual([CLOSE,3]);
  expect(page()).toBeNull();
});

it('takes from a body through the same queue and leaves its row open', () => {
  const t = start();
  t.open(2, BODY, [FOOD, HAT]);
  expect(page()).toBeNull();
  t.show(PILE);
  press(cell(0, 2));
  press(cell(1, 2));
  expect(t.sent).toEqual([[MOVE,255,255,66,0,0,FOOD,0,0,255,255,3,0,0,1]]);
  t.manager.removeItem(2, 0);
  vi.advanceTimersByTime(25);
  expect(t.sent[1]).toEqual([MOVE,255,255,66,0,0,HAT,0,0,255,255,3,0,0,1]);
  press('.close');
  expect(t.sent.slice(2)).toEqual([[CLOSE,0]]);
  expect(el('.body-row').hidden).toBe(false);
});

it('uses, wears and takes off, clearing a selection when the item changes', () => {
  const t = start();
  t.show(FOOD, HAT);
  press(cell(0));
  expect(el('.use').textContent).toBe('Eat');
  press('.use');
  expect(t.sent).toEqual([[USE,255,255,64,0,0,FOOD,0,0,0]]);
  t.manager.removeItem(0, 0);
  expect(el('.selected')).toBeNull();
  vi.advanceTimersByTime(25);
  press(cell(0));
  press('.use');
  expect(t.sent[1]).toEqual([MOVE,255,255,64,0,0,HAT,0,0,255,255,1,0,0,1]);
  t.manager.removeItem(0, 0);
  t.says(0x78, 1, HAT, 0);
  vi.advanceTimersByTime(25);
  press('[data-place="1"]');
  press('.use');
  expect(t.sent[2]).toEqual([MOVE,255,255,1,0,0,HAT,0,1,255,255,3,0,0,1]);
});

it.each(['.use', '.drop', '.more'])('never applies an old %s press to the thing that took its place', button => {
  const t = start();
  t.show(PILE, PILE);
  press(cell(0));
  const old = el(button);
  t.manager.removeItem(0, 0);
  expect(el('.selected')).toBeNull();
  press(cell(0));
  old.click();
  expect(t.sent).toEqual([]);
  expect(el('.action-sheet')).toBeNull();
  press(cell(1));
  expect(el('.selected')).toBeNull();
});

it('a hold and a right click open the full menu, and a stale choice cannot use a new item', () => {
  const t = start();
  t.show(PILE, FOOD, FOOD);
  hold(cell(0));
  expect(el('.action-sheet').textContent).toContain('Only a part…');
  el('.action-sheet .cancel').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true }));
  el('.action-sheet .cancel').dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }));
  el('.action-sheet .cancel').click();
  mouse(cell(1), { button: 2 });
  const eat = action('Eat');
  t.manager.removeItem(0, 1);
  expect(el('.action-sheet')).toBeNull();
  eat.click();
  expect(t.sent).toEqual([]);
});

it.each(['Drop', 'More', 'hold', 'right click'])('drops the chosen amount through %s', way => {
  const t = start();
  t.show(FOOD, PILE);
  press(cell(1));
  expect(el('output').textContent).toBe('87 of 87');
  const slider = page().querySelector('input')!;
  slider.value = '24';
  slider.dispatchEvent(new Event('input'));
  press('[aria-label="One more"]');
  expect(el('.drop').textContent).toContain('Drop 25');
  if (way !== 'Drop') {
    if (way === 'More') press('.more');
    else if (way === 'hold') hold(cell(1));
    else mouse(cell(1), { button: 2 });
    expect(el('output').textContent).toBe('25 of 87');
    expect(el('.action-sheet').textContent).not.toContain('Only a part');
    action('Drop').click();
  } else press('.drop');
  expect(t.sent).toEqual([[MOVE,255,255,64,0,1,PILE,0,1,100,0,200,0,7,25]]);
});

it('holds Use on a helpful target and sends it to the player without closing', () => {
  const t = start();
  t.world.playerCreatureId = 0x10203040;
  t.creature(t.world.playerCreatureId);
  t.show(POTION);
  press(cell(0));
  hold('.use');
  expect(t.sent).toEqual([[WITH,255,255,64,0,0,POTION,0,0,100,0,200,0,7,64,48,0]]);
  expect(t.inventory.visible).toBe(true);
});

it('offers a trade from More, cancels and then chooses a player', async () => {
  const t = start();
  t.creature(0x10203040);
  t.show(FOOD);
  press(cell(0));
  const offer = () => {
    press('.more');
    [...document.querySelectorAll('button')].find(button => button.textContent === 'Trade with…')!.click();
    expect(t.inventory.visible).toBe(false);
  };
  offer();
  el('.use-with-hint button').click();
  await Promise.resolve();
  expect(el('.selected').dataset.place).toBe('0:0');
  expect(t.sent).toEqual([]);
  offer();
  t.target();
  await Promise.resolve();
  expect(t.sent).toEqual([[0x7d,255,255,64,0,0,FOOD,0,0,64,48,32,16],[CLOSE,0]]);
  expect(page()).toBeNull();
});

it('keeps the selected item when cancelling Use and sends it to the tile on the next try', async () => {
  const t = start();
  t.show(POTION, ROPE);
  press(cell(1));
  expect(el('.use small')).toBeNull();
  press('.use');
  expect(t.inventory.visible).toBe(false);
  el('.use-with-hint button').click();
  await Promise.resolve();
  expect(el('.selected').dataset.place).toBe('0:1');
  expect(t.sent).toEqual([]);
  press('.use');
  t.target();
  await Promise.resolve();
  expect(t.sent).toEqual([[WITH,255,255,64,0,1,ROPE,0,1,100,0,200,0,7,FOOD,0,0],[CLOSE,0]]);
  expect(page()).toBeNull();
});

it('holds Drop, cancels and then puts the chosen amount on the tile before closing', async () => {
  const t = start();
  t.show(PILE);
  press(cell(0));
  press('[aria-label="One less"]');
  hold('.drop');
  expect(t.inventory.visible).toBe(false);
  el('.use-with-hint button').click();
  await Promise.resolve();
  expect(el('output').textContent).toBe('86 of 87');
  hold('.drop');
  t.containers.noteUse();
  t.target();
  await Promise.resolve();
  expect(t.sent).toEqual([]);
  vi.advanceTimersByTime(501);
  expect(t.sent).toEqual([[MOVE,255,255,64,0,0,PILE,0,0,100,0,200,0,7,86],[CLOSE,0]]);
  expect(page()).toBeNull();
});

it('stays away and keeps the bags when another aim takes the place of its own', async () => {
  const t = start();
  t.show(PILE, ROPE);
  press(cell(0));
  hold('.drop');
  t.interactions.armUseWith({ position: { x: 0xffff, y: 64, z: 1 }, thingId: ROPE, stackPos: 1 });
  await Promise.resolve();
  expect(page()).toBeNull();
  expect(t.interactions.isArmed).toBe(true);
  t.target();
  await Promise.resolve();
  expect(t.sent).toEqual([[WITH,255,255,64,0,1,ROPE,0,1,100,0,200,0,7,FOOD,0,0]]);
});

it('never drops a replacement when the source disappeared while aiming', async () => {
  const t = start();
  t.show(PILE);
  press(cell(0));
  hold('.drop');
  t.manager.updateItem(0, 0, { id: PILE, count: 87 });
  t.target();
  await Promise.resolve();
  expect(t.sent).toEqual([[CLOSE,0]]);
});

it('warns for five seconds from the last hit without closing or disturbing the other listener', () => {
  const t = start();
  t.show(FOOD);
  t.world.onAttackedBy = vi.fn();
  const hit = () => t.says(0x86, 1, 0, 0, 64, 0);
  hit();
  vi.advanceTimersByTime(4000);
  hit();
  vi.advanceTimersByTime(4999);
  expect(el('.attacked .gp-title').textContent).toBe('Attacked!');
  vi.advanceTimersByTime(1);
  expect(el('.gp-title').textContent).toBe('Inventory');
  expect(t.world.onAttackedBy).toHaveBeenCalledTimes(2);
  expect(t.sent).toEqual([]);
});

it('keeps a field out of the body row and shows the same things on the inventory page', () => {
  const t = start();
  t.manager.open({ containerId: 14, containerItemId: BODY, name: 'field', field: true, capacity: 30, hasParent: false, items: [{ id: FOOD }] });
  expect(windows()).toEqual(['14']);
  expect(el('.container-pane .name').textContent).toBe('On the ground');
  expect(document.querySelectorAll('.container-pane .cell')).toHaveLength(1);
  t.show(FOOD);
  expect(el('.other .name').textContent).toBe('On the ground');
  expect(el('.other .heading').textContent).not.toContain('30');
  expect(page().querySelectorAll('.other .cell')).toHaveLength(1);
  t.manager.removeItem(14, 0);
  vi.advanceTimersByTime(1000);
  expect(page().querySelectorAll('.other .cell:not(.filled)')).toHaveLength(1);
  expect(t.manager.get(14)?.field).toBe(true);
});

it('leaves the game in view for a floor bag, and the page has the same bags', () => {
  const t = start();
  t.open(t.manager.nextFreeId(false, false, { x: 100, y: 200, z: 7 })!, BAG, [FOOD]);
  expect(page()).toBeNull();
  expect(windows()).toEqual(['0']);
  t.inventory.show();
  vi.advanceTimersByTime(250);
  expect(t.sent).toEqual([[USE,255,255,3,0,0,PACK,0,3,1]]);
  t.open(1, PACK, [HAT]);
  expect(windows()).toEqual([]);
  expect([el('.pack').dataset.containerId, el('.other').dataset.containerId]).toEqual(['1', '0']);
});

it('moving out of hold range and back neither aims nor drops', () => {
  const t = start();
  t.show(PILE);
  press(cell(0));
  const drop = el('.drop');
  const finger = { pointerType: 'touch', isPrimary: true, pointerId: 7, bubbles: true };
  drop.dispatchEvent(new PointerEvent('pointerdown', finger));
  drop.dispatchEvent(new PointerEvent('pointermove', { ...finger, clientX: 11 }));
  drop.dispatchEvent(new PointerEvent('pointermove', finger));
  vi.advanceTimersByTime(600);
  drop.dispatchEvent(new PointerEvent('pointerup', finger));
  drop.dispatchEvent(new PointerEvent('click', { ...finger, detail: 1 }));
  vi.advanceTimersByTime(501);
  expect(t.sent).toEqual([]);
  expect(t.inventory.visible).toBe(true);
});

it.each(['bag', 'worn', 'part in bag', 'part worn'])('closes the %s menu and disables its old buttons', where => {
  const t = start();
  t.says(0x78, 10, PILE, 0, 87);
  t.show(PILE);
  hold(where.includes('worn') ? '[data-place="10"]' : cell(0));
  if (where.startsWith('part')) action('Only a part').click();
  const old = action(where === 'part worn' ? 'Unequip' : where === 'part in bag' ? 'Drop' : 'Look');
  if (where.includes('worn')) back();
  else {
    t.onPhone.active = false;
    t.inventory.redraw();
  }
  expect(el('.action-sheet')).toBeNull();
  t.onPhone.active = true;
  t.inventory.redraw();
  t.inventory.show();
  t.sent.length = 0;
  old.click();
  expect(t.sent).toEqual([]);
});

it('guards the original release through a second finger and the return from cancelled aim', async () => {
  const t = start();
  t.show(PILE);
  press(cell(0));
  const finger = (type: string, pointerId: number) => new PointerEvent(type, {
    pointerId, isPrimary: pointerId !== 2, pointerType: 'touch', bubbles: true, detail: type === 'click' ? 1 : 0,
  });
  const underneath = document.body.appendChild(document.createElement('button'));
  const clicked = vi.fn();
  underneath.onclick = clicked;
  el('.drop').dispatchEvent(finger('pointerdown', 1));
  vi.advanceTimersByTime(600);
  expect(t.inventory.visible).toBe(false);
  underneath.dispatchEvent(finger('pointerdown', 2));
  underneath.dispatchEvent(finger('pointerup', 2));
  vi.advanceTimersByTime(1000);
  underneath.dispatchEvent(finger('pointerup', 1));
  underneath.dispatchEvent(finger('click', 1));
  expect(clicked).not.toHaveBeenCalled();
  underneath.dispatchEvent(finger('pointerdown', 3));
  el('.use-with-hint button').click();
  await Promise.resolve();
  expect(t.inventory.visible).toBe(true);
  const close = el('.inventory-page .close');
  close.addEventListener('click', clicked);
  for (const type of ['pointerup', 'click']) close.dispatchEvent(finger(type, 3));
  expect(clicked).not.toHaveBeenCalled();
  for (const type of ['pointerdown', 'pointerup', 'click']) close.dispatchEvent(finger(type, 4));
  expect(page()).toBeNull();
});

it('removes release listeners without a click and adds none for Back with no finger down', () => {
  const t = start();
  t.show(FOOD);
  const added = vi.spyOn(window, 'addEventListener'), removed = vi.spyOn(window, 'removeEventListener');
  back();
  expect(added.mock.calls.map(([type]) => type)).not.toContain('click');
  t.inventory.show();
  added.mockClear();
  page().dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, pointerType: 'touch', bubbles: true }));
  back();
  window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4 }));
  vi.advanceTimersByTime(1000);
  for (const [type, listener] of added.mock.calls) expect(removed).toHaveBeenCalledWith(type, listener, true);
});

it('closes a very late new window requested from the second bag', () => {
  const t = start();
  t.show(BAG);
  press(cell(0));
  t.open(1, BAG, [BAG], true);
  hold(cell(0, 1));
  action('Open in new window').click();
  expect(t.sent.at(-1)).toEqual([USE,255,255,65,0,0,BAG,0,0,2]);
  press('.close');
  vi.advanceTimersByTime(20000);
  t.manager.close(1);
  t.open(2, BAG, [], true);
  expect(t.sent.at(-1)).toEqual([CLOSE,2]);
  expect(page()).toBeNull();
});

it('leaves a floor bag alone when it reuses an unanswered backpack number', () => {
  const t = start();
  t.inventory.show();
  press('.close');
  vi.advanceTimersByTime(6000);
  expect(t.floor()).toBe(0);
  expect(windows()).toEqual(['0']);
  expect(t.manager.isClosing(0)).toBe(false);
});

it('closes a floor bag that goes, and leaves the backpack', () => {
  const t = start();
  t.inventory.toggleBags();
  t.open(0, PACK, []);
  const id = t.floor();
  expect(windows()).toEqual(['0', String(id)]);
  t.sent.length = 0;
  t.manager.close(id);
  expect([windows(), t.sent, page()]).toEqual([['0'], [], null]);
});

it('keeps the page when a floor bag goes', () => {
  const t = start();
  t.show();
  t.manager.close(t.floor());
  expect(t.inventory.visible).toBe(true);
});

it('does not reopen on touch after switching to the controller', () => {
  const t = start();
  t.open(2, BODY, [FOOD]);
  t.show(FOOD);
  hold(cell(0));
  t.onPhone.active = false;
  t.onPhone.controller = true;
  expect(t.inventory.redraw()).toBe(true);
  expect(t.sent).toEqual([[CLOSE,0]]);
  expect(el('.action-sheet')).toBeNull();
  t.onPhone.active = true;
  t.onPhone.controller = false;
  t.inventory.redraw();
  t.manager.close(0);
  expect(page()).toBeNull();
});

it('keeps the fixed Phone look from opening a second inventory with the controller', () => {
  const t = start();
  t.show(FOOD);
  t.openController();
  expect(el('.inventory-screen')).not.toBeNull();
  expect(page()).toBeNull();
  t.floor();
  t.inventory.show();
  t.inventory.toggle();
  expect(page()).toBeNull();
});

it('keeps mouse modifiers, walking and the inventory key in a small window', () => {
  const t = start();
  t.show(BAG);
  mouse(cell(0), { shiftKey: true });
  mouse(cell(0), { altKey: true });
  mouse(cell(0), { metaKey: true });
  expect(t.sent.map(packet => packet[0])).toEqual([0x8c, USE]);
  expect(el('.action-sheet')).toBeNull();
  const keyboard = createKeyboard({ blocked: takesKeys });
  const unbind = bindDesktopShortcuts(vi.fn(), vi.fn(), undefined, { press: binding => { if (binding === 'action:inventory') t.inventory.toggle(); } });
  try {
    page().dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    expect(keyboard.heldDirection).not.toBeNull();
    page().dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', bubbles: true }));
    expect(page()).toBeNull();
  } finally { keyboard.destroy(); unbind(); }
});

it('stops watching a mouse press when a redraw removes the cell', () => {
  const t = start();
  t.show(FOOD);
  const target: Window = window;
  const added = vi.spyOn(target, 'addEventListener'), removed = vi.spyOn(target, 'removeEventListener');
  el(cell(0)).dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', buttons: 1 }));
  const move = added.mock.calls.find(([type]) => type === 'pointermove')!;
  t.manager.removeItem(0, 0);
  expect(removed).toHaveBeenCalledWith(...move);
  window.dispatchEvent(new PointerEvent('pointercancel'));
});

it('reuses an inventory entry, survives a pending Back and closes on the next Back', () => {
  const t = start();
  history.pushState({ inventory: true }, '');
  const push = vi.spyOn(history, 'pushState');
  vi.mocked(history.back).mockImplementationOnce(() => {});
  t.show();
  expect(push).not.toHaveBeenCalled();
  press('.close');
  t.inventory.show();
  expect(push).not.toHaveBeenCalled();
  back();
  expect(t.inventory.visible).toBe(true);
  expect(push).toHaveBeenCalledTimes(1);
  back();
  expect(page()).toBeNull();
  expect(history.back).toHaveBeenCalledTimes(1);
});

describe('the small windows', () => {
  const inWindow = (id: number, what: string) => el(`.container-pane [data-container-id="${id}"] ${what}`);
  /** The backpack is open, with a bag, and one is inside that bag. */
  function inside() {
    const t = start();
    t.inventory.toggleBags();
    t.open(0, PACK, [BAG]);
    t.open(0, BAG, [FOOD], true);
    t.sent.length = 0;
    return t;
  }

  it('opens the backpack with the bag button and closes every bag with it', () => {
    const t = start();
    t.inventory.toggleBags();
    expect(t.sent).toEqual([[USE,255,255,3,0,0,PACK,0,3,0]]);
    t.open(0, PACK, [FOOD]);
    t.open(1, BAG, []);
    expect([page(), windows()]).toEqual([null, ['0', '1']]);
    t.sent.length = 0;
    t.inventory.toggleBags();
    expect(t.sent).toEqual([[CLOSE,0], [CLOSE,1]]);
  });

  it('closes the page with the bag button, and its bags do not come back as windows', () => {
    const t = start();
    t.show(FOOD);
    t.inventory.toggleBags();
    expect([page(), windows()]).toEqual([null, []]);
    expect(t.sent).toEqual([[CLOSE,0]]);
  });

  it('shows the page when no backpack is worn', () => {
    const t = start();
    t.says(0x79, 3);
    t.inventory.toggleBags();
    expect(t.inventory.visible).toBe(true);
  });

  it('puts the backpack beside the bag inside it, on the left', () => {
    const t = inside();
    inWindow(0, '.beside').click();
    expect(t.sent).toEqual([[USE,255,255,3,0,0,PACK,0,3,1]]);
    t.open(1, PACK, [BAG]);
    expect(windows()).toEqual(['1', '0']);
    expect(el('.container-pane .beside')).toBeNull();
  });

  it('closes the second backpack when the way up ends at the one already open', () => {
    const t = inside();
    inWindow(0, '.beside').click();
    t.open(1, PACK, [BAG]);
    t.sent.length = 0;
    inWindow(0, '.up').click();
    expect(t.sent).toEqual([[UP,0]]);
    t.open(0, PACK, [BAG]);
    expect(t.sent.slice(1)).toHaveLength(1);
    expect(t.sent[1][0]).toBe(CLOSE);
  });

  it('puts a third window in the place of the second', () => {
    const t = start();
    t.inventory.toggleBags();
    t.open(0, PACK, []);
    const second = t.floor();
    t.sent.length = 0;
    t.floor();
    expect(t.sent).toEqual([[CLOSE,second]]);
  });

  /** Something was just used: the next move waits, and closing waits for that. */
  function moveWaits(t: ReturnType<typeof start>) {
    const item = t.manager.get(0)!.items[0];
    t.containers.use(item, () => {});
    t.containers.move(item, () => true);
  }

  it('opens the backpack when the bag button is tapped while the page still closes', () => {
    const t = start();
    t.show(FOOD);
    moveWaits(t);
    press('.close');
    t.inventory.toggleBags();
    expect(t.sent).toEqual([]);
    vi.advanceTimersByTime(600);
    t.manager.removeItem(0, 0);
    vi.advanceTimersByTime(100);
    expect(t.sent).toEqual([[CLOSE,0], [USE,255,255,3,0,0,PACK,0,3,1]]);
    t.manager.close(0);
    t.open(1, PACK, []);
    expect(windows()).toEqual(['1']);
  });

  it('leaves the bags open for the page that was opened meanwhile', () => {
    const t = start();
    t.inventory.toggleBags();
    t.open(0, PACK, [FOOD]);
    moveWaits(t);
    t.sent.length = 0;
    t.inventory.toggleBags();
    t.inventory.show();
    vi.advanceTimersByTime(600);
    t.manager.removeItem(0, 0);
    vi.advanceTimersByTime(100);
    expect(t.sent).toEqual([]);
    expect(el('.pack').dataset.containerId).toBe('0');
  });

  it('keeps the left window in use when its bag was open on the right and closes', () => {
    const t = inside();
    inWindow(0, '.beside').click();
    t.open(1, PACK, [BAG, FOOD]);
    const food = t.manager.get(1)!.items[1];
    inWindow(1, '.cell.filled').click();
    expect(t.sent.at(-1)).toEqual([USE,255,255,65,0,0,BAG,0,0,1]);
    expect(t.containers.find(food)).toBeNull();
    t.manager.close(0);
    expect(t.containers.find(food)).not.toBeNull();
    expect(windows()).toEqual(['1']);
  });

  it('does not use the backpack again while the way up to it is not answered', () => {
    const t = inside();
    inWindow(0, '.up').click();
    inWindow(0, '.beside').click();
    expect(t.sent).toEqual([[UP,0]]);
  });

  it('closes a backpack that came late', () => {
    const t = start();
    t.inventory.toggleBags();
    vi.advanceTimersByTime(6000);
    t.open(0, PACK, []);
    expect(windows()).toEqual(['0']);
    t.inventory.toggleBags();
    expect(t.sent.at(-1)).toEqual([CLOSE,0]);
  });

  it('shows the backpack that the page asked for before it closed', () => {
    const t = start();
    t.inventory.show();
    vi.advanceTimersByTime(250);
    press('.close');
    t.inventory.toggleBags();
    t.open(0, PACK, []);
    expect(windows()).toEqual(['0']);
    expect(t.sent).toHaveLength(1);
  });

  it('never draws more than two', () => {
    const t = start();
    t.onPhone.controller = true;
    for (const id of [0, 1, 2, 3]) t.open(id, BAG, []);
    expect(windows()).toEqual(['2', '3']);
  });

  it('makes room for the whole battle list, which stands where the second one is', () => {
    const t = inside();
    inWindow(0, '.beside').click();
    t.open(1, PACK, [BAG]);
    t.sent.length = 0;
    const list = paneSlot(() => {}, 'whole-battle');
    list.set(true);
    list.set(false);
    expect(t.sent).toEqual([[CLOSE,0]]);
  });

  it('leaves a body to its own row', () => {
    const t = start();
    t.inventory.toggleBags();
    t.open(0, PACK, []);
    t.open(1, BODY, [FOOD]);
    expect(windows()).toEqual(['0']);
  });
});
