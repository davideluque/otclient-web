// @vitest-environment happy-dom
// #766: one button loots; every other button stays what it is, and a fight gives the button back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Container } from 'pixi.js';
import { ContainerManager } from '../lib/containers';
import type { GameWorld, WorldCreature } from '../lib/GameWorld';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';
import { defaultGestures } from '../lib/gamepad/gestures';
import { saveGestures } from '../lib/gamepad/gesturePreferences';
import { createPresets } from '../lib/gamepad/presets';
import { saveLootButton } from '../lib/gamepad/bindings';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { InteractionsHandle, OpenableThing } from '../lib/jamera/interactions';
import { GameProtocol } from '../lib/net/8.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapTileItem, WirePosition } from '../lib/net/common/types';
import { Direction } from '../lib/player';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
  // No canvas here to measure text with.
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(text => ({ width: text.length * 6, height: 13 }) as CanvasTextMetrics);
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const X = 0, CIRCLE = 1, SQUARE = 2, TRIANGLE = 3, L1 = 4, R1 = 5, R3 = 11, UP = 12, RIGHT = 15, TOUCHPAD = 17;
const RAT = 0x40000001, BODY = 106, CHEST = 107, GOLD = 114, SWORD = 115, FOOD = 116, ROPE = 117;
const CLOSE = 0x87, MOVE = 0x78;

function setup() {
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const presets = createPresets(), { words } = presets;
  Object.assign(words, { 0: 'exori', 1: 'exura', 2: 'exori gran', 3: 'utani hur', 4: 'utevo lux', 6: 'exura vita' });
  presets.save();

  const manager = new ContainerManager(), armUseWith = vi.fn();
  const sent: Uint8Array[] = [];
  const client = { getProtocol: () => new GameProtocol(), send: (packet: OutputPacket) => { sent.push(packet.toUint8Array()); return true; } } as unknown as GameClient;
  const control = controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const combat = { targetId: 0, cooldownUntil: () => 0, attackNextMonster: vi.fn(), nextMonster: () => null, manaCost: () => 0, cast: vi.fn() };
  const creatures: WorldCreature[] = [];
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0, playerCreatureId: 1, tileRevision: 0, creatureRevision: 0,
    getCreature: (id: number) => id === 1 ? { id: 1, direction: 1, name: 'Me' } : creatures.find(c => c.id === id), getAllCreatures: () => creatures,
    onCreatureDied: null, onAttackedBy: null, mayLootAt: () => true, canSee: () => true } as unknown as GameWorld;
  const tiles = new Map<string, OpenableThing[]>();
  const at = ({ x, y }: WirePosition) => [...tiles.get(x + ',' + y) ?? []];
  const used: Array<{ id: number; thing: OpenableThing }> = [];
  const open = (thing: OpenableThing, asked: (id: number, itemId: number) => void) => {
    used.push({ id: used.length, thing });
    asked(used.length - 1, thing.thingId);
    return true;
  };
  const useTile = (position: WirePosition, asked: (id: number, itemId: number) => void) => open(at(position)[0], asked);
  const interactions = { useWithArmed: false, cancelUseWith: vi.fn(), containersOn: at, openThing: open, useTile, useVerbOf: () => null,
    describeTile: (position: WirePosition) => ({ inReach: true, sceneryPrompt: true, creatureId: null,
      ...at(position)[0] ? { use: 'open', useVerb: 'Open', useTarget: at(position)[0] } : { use: null } }) } as unknown as InteractionsHandle;
  control.enter(combat as unknown as CombatBindingHandle);
  control.bindInventory({ client, containers: manager, equipment: new Map(), subscribeEquipment: () => () => {},
    player: () => ({ x: world.playerX, y: world.playerY, z: 7 }), floorItem: () => null, renderThumb: () => null, capacity: () => null,
    isContainer: id => id === BODY || id === CHEST, isStackable: id => id === GOLD, wornIn: id => id === SWORD ? 5 : null, nameOf: id => id === SWORD ? 'sword' : null,
    useVerb: id => id === FOOD ? 'Eat' : null, needsTarget: id => id === ROPE, useOnSelf: vi.fn(), armUseWith }, { isBody: id => id === BODY, leaveOut: () => {} });
  control.bindWorld(new Container(), world, interactions, id => id >= RAT, combat as unknown as CombatBindingHandle,
    (id, itemId, thing) => control.expectContainer(id, itemId, thing));

  const tick = (ms = 16) => { now += ms; frame(now); };
  const button = (index: number, down: boolean) => { pad.buttons[index] = { pressed: down, value: Number(down) }; };
  const press = (index: number) => { button(index, true); tick(); };
  const release = (index: number) => { button(index, false); tick(); };
  const tap = (index: number) => { press(index); release(index); };
  function put(x: number, id = BODY) {
    const position = { x, y: 100, z: 7 }, here = at(position), item = { id } as MapTileItem;
    tiles.set(x + ',100', [{ position, thingId: id, stackPos: 1, item }, ...here]);
    (world as { tileRevision: number }).tileRevision++;
  }
  function kill(x: number) {
    put(x);
    world.onCreatureDied!({ id: RAT, x, y: 100, z: 7, health: 0 } as WorldCreature);
  }
  /** The server opens what was asked for, with these items. */
  const reply = (...items: number[]) => {
    const { id, thing } = used[used.length - 1];
    manager.open({ containerId: id, containerItemId: thing.thingId, name: 'dead rat', capacity: 8, hasParent: false,
      items: items.map((item, i) => ({ id: item, count: i + 2 })) });
    tick();
  };
  const monster = (x: number, name = 'Rat') => { creatures.push({ id: RAT + 1, name, x, y: 100, z: 7, health: 50 } as WorldCreature); tick(); };
  const on = (key: string) => document.querySelector<HTMLElement>(`.controller-hud ul[data-set="0"] li[data-key=${key}]`)!;
  /** What the picture says the button does. */
  const says = (key: string) => on(key).dataset.loots === 'true' ? on(key).querySelector('.pad-does')!.textContent : 'hotkey';
  const selected = () => document.querySelector('.loot-row [aria-current=true]')?.getAttribute('aria-label') ?? null;
  const ops = () => sent.map(packet => packet[0]);
  tap(L1);
  return { interactions: interactions as unknown as { useWithArmed: boolean; cancelUseWith: ReturnType<typeof vi.fn> }, control, manager, armUseWith, combat, creatures, world, used, sent, ops, tick, button, press, release, tap, put, kill, reply, monster, says, on, selected, pad };
}
/** Two items in one open body, the first selected. */
function looting() {
  const t = setup();
  t.kill(101); t.tick(400); t.tap(X); t.reply(GOLD, SWORD);
  return t;
}

it('opens the kill, takes pile after pile with the same button, and says on it what it does', () => {
  const t = setup();
  expect(t.says('cross')).toBe('hotkey');
  t.kill(101); t.tick(400);
  expect([t.says('cross'), t.says('circle')]).toEqual(['Loot', 'hotkey']);
  t.tap(X); t.reply(GOLD, SWORD);
  expect([t.says('cross'), t.says('circle'), t.selected()]).toEqual(['Take', 'Close', 'Stack of 2']);
  t.tap(X);
  expect([t.ops(), t.selected()]).toEqual([[MOVE], 'Sword']);
  t.tap(X);
  expect(t.ops()).toEqual([MOVE]); // The second waits for the first.
  t.manager.removeItem(0, 0); t.tick();
  expect(t.ops()).toEqual([MOVE, MOVE]);
  t.manager.removeItem(0, 0); t.tick();
  expect(t.ops()).toEqual([MOVE, MOVE, CLOSE]);
  expect(t.combat.cast).not.toHaveBeenCalled();
  expect(t.says('cross')).toBe('hotkey');
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledWith('exori');
});

describe('one press is one thing', () => {
  it('held through the kill it stays the hotkey, and right after the kill it is still the hotkey', () => {
    const t = setup();
    t.monster(101); t.press(X);
    t.creatures.pop(); t.kill(101); t.tick(); t.tick(1000);
    expect(t.used).toHaveLength(0);
    t.release(X);
    t.monster(99); t.creatures.pop(); t.tick();
    t.tap(X);
    expect(t.used).toHaveLength(0);
    expect(t.combat.cast).toHaveBeenCalledTimes(2);
  });
  it('a press that opened takes nothing, however long it is held', () => {
    const t = setup();
    t.kill(101); t.tick(400); t.press(X); t.reply(GOLD);
    t.tick(3000); t.release(X);
    expect(t.ops()).toEqual([]);
  });
  it('a press that took does not cast when a monster comes', () => {
    const t = looting();
    t.press(X); t.monster(99); t.tick(1000); t.release(X);
    expect(t.combat.cast).not.toHaveBeenCalled();
  });
  it('goes on repeating a held hotkey after the kill', () => {
    const presets = createPresets();
    presets.repeat[0] = true;
    presets.save();
    const t = setup();
    t.monster(101); t.press(X);
    t.creatures.pop(); t.kill(101); t.tick(400); t.tick(400);
    expect(t.combat.cast.mock.calls.length).toBeGreaterThan(2);
    expect(t.used).toHaveLength(0);
  });
});

describe('a fight', () => {
  it('gives the button back in the very frame a monster attacks, also when it misses from afar', () => {
    const t = looting();
    t.creatures.push({ id: RAT + 1, name: 'Archer', x: 104, y: 100, z: 7, health: 100 } as WorldCreature);
    t.world.onAttackedBy!(RAT + 1);
    t.tap(X);
    expect(t.combat.cast).toHaveBeenCalledWith('exori');
    expect(t.ops()).toEqual([]);
    expect([t.says('cross'), t.selected()]).toEqual(['hotkey', null]);
    expect(document.querySelector<HTMLElement>('.loot-row')!.hidden).toBe(false);
  });
  it('does not count poison from somebody who is gone', () => {
    const t = looting();
    t.control.hitBy('Snake'); t.tick();
    expect(t.says('cross')).toBe('Take');
  });
  it('is not left again by a D-pad that was already held', () => {
    const t = looting();
    t.press(RIGHT);
    t.monster(99); t.tick(400); t.tick(400);
    expect([t.selected(), t.control.heldDirection]).toEqual([null, null]);
    t.tap(X);
    expect(t.combat.cast).toHaveBeenCalledWith('exori');
    t.release(RIGHT); t.press(RIGHT);
    expect(t.selected()).toBe('Sword');
  });
  it('needs one press of the D-pad for the selection, which walks nowhere', () => {
    const t = looting();
    t.monster(99);
    t.press(RIGHT);
    expect([t.selected(), t.control.heldDirection]).toEqual(['Stack of 2', null]);
    t.release(RIGHT); t.tap(X);
    expect(t.ops()).toEqual([MOVE]);
    t.tick(2600); t.tap(X);
    expect(t.combat.cast).toHaveBeenCalledTimes(1);
  });
});

describe('using and dropping right there (#947)', () => {
  /** The bytes of a slot in the open body, as the server reads them. */
  const slotOf = (index: number) => [0xff, 0xff, 0x40, 0, index];
  const bytes = (packet: Uint8Array) => [...packet];

  function opened(...items: number[]) {
    const t = setup();
    t.kill(101); t.tick(400); t.tap(X); t.reply(...items);
    return t;
  }
  it('triangle eats the food in the body, again and again, and never casts its hotkey', () => {
    const t = opened(FOOD, SWORD);
    expect([t.says('triangle'), t.says('square')]).toEqual(['Eat', 'Drop']);
    t.tap(TRIANGLE);
    t.manager.updateItem(0, 0, { id: FOOD, count: 1 }); t.tick();
    t.tap(TRIANGLE);
    expect(t.sent.map(bytes)).toEqual([0, 1].map(() => [0x82, ...slotOf(0), FOOD, 0, 0, 0]));
    t.tap(RIGHT);
    expect([t.selected(), t.says('triangle'), t.on('triangle').dataset.useless]).toEqual(['Sword', 'Use', 'true']);
    t.tap(TRIANGLE);
    expect(t.sent).toHaveLength(2);
    expect(t.combat.cast).not.toHaveBeenCalled();
  });
  it('square drops the whole pile on the tile of the player and goes on to the next item', () => {
    const t = opened(GOLD, SWORD);
    t.tap(SQUARE);
    expect(t.sent.map(bytes)).toEqual([[MOVE, ...slotOf(0), GOLD, 0, 0, 100, 0, 100, 0, 7, 2]]);
    expect(t.selected()).toBe('Sword');
    expect(t.combat.cast).not.toHaveBeenCalled();
  });
  it('triangle asks where to use a rope, and opens a bag that lies in the body', () => {
    const t = opened(ROPE);
    t.tap(TRIANGLE);
    expect(t.armUseWith.mock.calls[0][0]).toEqual({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: ROPE, stackPos: 0 });
    const bag = opened(CHEST);
    bag.tap(TRIANGLE);
    expect(bag.sent.map(bytes)).toEqual([[0x82, ...slotOf(0), CHEST, 0, 0, 1]]);
    bag.manager.open({ containerId: 1, containerItemId: CHEST, name: 'bag', capacity: 8, hasParent: true, items: [{ id: SWORD }] });
    bag.tick();
    expect(document.querySelector('.inventory-screen')).not.toBeNull();
  });
  it('puts a rope away when it is no longer where it was, before it can be used on something', () => {
    const t = opened(GOLD, ROPE);
    t.armUseWith.mockImplementation(() => { t.interactions.useWithArmed = true; });
    t.tap(RIGHT); t.tap(TRIANGLE); t.tick();
    expect(t.interactions.cancelUseWith).not.toHaveBeenCalled();
    t.manager.removeItem(0, 0); t.tick(); // Somebody else took the gold: the rope moved up.
    expect(t.interactions.cancelUseWith).toHaveBeenCalledOnce();
  });
  it('leaves square and triangle their hotkeys while the body is still opening', () => {
    const t = setup();
    t.kill(101); t.tick(400); t.tap(X);
    expect([t.says('cross'), t.says('triangle'), t.says('square')]).toEqual(['Take', 'hotkey', 'hotkey']);
  });
  it('both are hotkeys again in a fight and after the last item', () => {
    const t = opened(FOOD);
    t.monster(99);
    expect([t.says('triangle'), t.says('square')]).toEqual(['hotkey', 'hotkey']);
    t.tap(TRIANGLE); t.tap(SQUARE);
    expect(t.combat.cast.mock.calls.map(call => call[0])).toEqual(['utani hur', 'exori gran']);
    expect(t.sent).toHaveLength(0);
  });
  it('the loot button comes first: with triangle as the loot button, cross uses', () => {
    saveLootButton('triangle');
    const t = setup();
    t.kill(101); t.tick(400); t.tap(TRIANGLE); t.reply(FOOD, SWORD);
    expect([t.says('triangle'), t.says('cross'), t.says('square')]).toEqual(['Take', 'Eat', 'Drop']);
    t.tap(X);
    expect(t.ops()).toEqual([0x82]);
  });
});

describe('every other button', () => {
  it('stays a hotkey while an item is selected, and so do both other sets', () => {
    const t = looting();
    t.tap(R1);
    t.press(L1); t.tap(X); t.release(L1);
    expect(t.combat.cast.mock.calls.map(call => call[0])).toEqual(['utevo lux', 'exura vita']);
    expect(t.ops()).toEqual([]);
  });
  it('walks with the left stick and chooses with the D-pad', () => {
    const t = looting();
    t.press(RIGHT);
    expect([t.selected(), t.control.heldDirection]).toEqual(['Sword', null]);
    t.release(RIGHT);
    t.pad.axes[0] = 1; t.tick();
    expect(t.control.heldDirection).toBe(Direction.East);
    expect(t.control.stillHolding(Direction.East)).toBe(true);
    expect(t.selected()).toBe('Sword');
  });
  it('a D-pad held while the last body closes walks only after a new press', () => {
    const t = looting();
    t.press(UP); t.tap(CIRCLE);
    t.tick(500);
    expect(t.control.heldDirection).toBeNull();
    t.release(UP); t.press(UP);
    expect(t.control.heldDirection).toBe(Direction.North);
  });
  it('a D-pad that was walking when the body opened moves no selection', () => {
    const t = setup();
    t.kill(101); t.tick(400); t.press(RIGHT); t.tap(X); t.reply(GOLD, SWORD); t.tick(1000);
    expect(t.selected()).toBe('Stack of 2');
  });
  it('the touchpad opens the inventory on the selected item', () => {
    const t = looting();
    t.tap(RIGHT); t.tap(TOUCHPAD);
    expect(document.querySelector('.inventory-screen')).not.toBeNull();
  });
});

it('circle closes the bodies, and does not offer them again', () => {
  const t = looting();
  t.tap(CIRCLE);
  expect(t.ops()).toEqual([CLOSE]);
  t.manager.close(0); t.tick(1000);
  expect([t.says('cross'), t.says('circle')]).toEqual(['hotkey', 'hotkey']);
});

describe('R3', () => {
  it('opens a body into the same row, and goes on with it instead of closing it', () => {
    const t = setup();
    t.kill(101); t.tick(400); t.tap(R3); t.reply(GOLD);
    expect(t.says('cross')).toBe('Take');
    t.tick(1000); t.monster(99); t.creatures.pop(); t.tick(4000);
    t.tap(R3); t.tick();
    expect(t.used).toHaveLength(1);
    expect(t.says('cross')).toBe('Take');
  });
  it('leaves a chest out of the inventory when a fight starts before it opens', () => {
    const t = setup();
    t.put(101, CHEST); t.tick(400); t.tap(R3); t.monster(99); t.reply(GOLD); t.tick();
    expect(document.querySelector('.inventory-screen')).toBeNull();
  });
  it('opens a chest in the inventory', () => {
    const t = setup();
    t.put(101, CHEST); t.tick(400); t.tap(R3); t.reply(GOLD); t.tick();
    expect(document.querySelector('.inventory-screen')).not.toBeNull();
    expect(document.querySelector<HTMLElement>('.loot-row')!.hidden).toBe(true);
  });
});

it('loots with the button chosen in Hotkeys, and leaves cross alone', () => {
  saveLootButton('square');
  const t = setup();
  t.kill(101); t.tick(400);
  expect([t.says('cross'), t.says('square')]).toEqual(['hotkey', 'Loot']);
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledWith('exori');
  t.tap(SQUARE); t.reply(GOLD); t.tap(SQUARE);
  expect(t.ops()).toEqual([MOVE]);
});

it('loots with R3 when that is chosen, and does not use the tile as well', () => {
  saveLootButton('r3');
  const t = setup();
  t.kill(99); t.tick(400);
  expect(document.querySelector('.controller-r3')!.textContent).toContain('Loot');
  t.press(L1);
  expect(document.querySelector('.controller-r3')!.textContent).not.toContain('Loot');
  t.release(L1); t.tick(400);
  t.tap(R3); t.reply(GOLD); t.tap(R3);
  expect(t.used).toHaveLength(1);
  expect(t.ops()).toEqual([MOVE]);
});

it('a heal on R3 as loot button is kept like any other', () => {
  saveLootButton('r3');
  const gestures = defaultGestures(); gestures.r3 = { press: 'exura', hold: '' };
  saveGestures(gestures);
  const t = setup();
  t.control.health(100, 200);
  t.monster(101); t.creatures.pop(); t.kill(99); t.tick(400);
  t.tap(R3);
  expect(t.combat.cast).toHaveBeenCalledWith('exura');
  t.tick(2000); t.tap(R3); t.tick(2900);
  expect(t.used).toHaveLength(0);
  t.tick(200); t.tap(R3);
  expect(t.used).toHaveLength(1);
});

it('circle that closes a panel does nothing to the bodies', () => {
  const t = looting(), close = vi.fn();
  t.control.paneToggled(close);
  t.tap(CIRCLE);
  expect(close).toHaveBeenCalled();
  expect(t.ops()).toEqual([]);
  expect(t.selected()).toBe('Stack of 2');
  t.control.paneToggled(close);
  t.press(CIRCLE); t.tap(X); // Circle is still down.
  expect(t.ops()).toEqual([MOVE]);
});

it('says that circle closes the skills just opened, but writes nothing for the battle list (#948)', () => {
  const t = setup(), close = vi.fn(), says = () => document.querySelector('.controller-world-action')!.textContent;
  t.press(X); t.tick(400); t.control.paneToggled(close); t.tick();
  expect(says()).toBe('○ Close');
  t.control.paneToggled(close, false); t.tick();
  expect(says()).toBe('');
  t.tap(CIRCLE); // It works all the same.
  expect(close).toHaveBeenCalledOnce();
});

it('says why something was not taken and keeps the body open', () => {
  const t = looting();
  t.tap(X);
  t.control.refuseLoot('This object is too heavy for you to carry.'); t.tick();
  expect(document.querySelector('.controller-world-action')!.textContent).toBe('This object is too heavy for you to carry.');
  expect(t.selected()).toBe('Stack of 2');
});
