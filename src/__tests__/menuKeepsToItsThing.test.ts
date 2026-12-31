// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, type Application } from 'pixi.js';
import { TILE_SIZE } from '../constants';
import { DatAttr, type ThingType } from '../lib/dat';
import { bindControllerWorld } from '../lib/gamepad/worldControls';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { bindInteractions } from '../lib/jamera/interactions';
import { openCreatureMenu, openTileMenu } from '../lib/jamera/tileMenu';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapCreature, MapTile } from '../lib/net/common/types';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';

document.elementFromPoint = () => null; // Not in jsdom.

const GROUND = 100, ROPE = 2120, BAG = 1987, CHAIR = 1650, COIN = 2148;
const ME = 0x10000001, SAM = 0x20000002, EVA = 0x20000003;
const at = { x: 51, y: 50, z: 7 };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren(); });

/** A real world and real interactions around one tile; the newest item comes first, right after the ground and the creatures. */
function setup(protocol: Protocol76 | Protocol86 = new Protocol86(), ...ids: number[]) {
  const world = new GameWorld(protocol);
  Object.assign(world, { playerX: 50, playerY: 50, playerZ: 7, playerCreatureId: ME });
  const item = (id: number) => ({ kind: 'item' as const, item: { id, count: 1 } });
  const creature = (id: number) => ({ kind: 'creature' as const, creature: { id } as MapCreature });
  const tiles: Record<string, MapTile['things']> = { '51,50': [item(GROUND), ...ids.map(item)] };
  vi.spyOn(world, 'getTile').mockImplementation((x, y, z) => {
    const things = z === 7 ? tiles[`${x},${y}`] : undefined;
    return things && { x, y, z, things, items: things.flatMap(t => t.kind === 'item' ? [t.item] : []), creatures: things.flatMap(t => t.kind === 'creature' ? [t.creature] : []) };
  });
  const people = new Map<number, WorldCreature>();
  vi.spyOn(world, 'getCreature').mockImplementation(id => people.get(id));
  /** Puts somebody on a tile, off the one they stood on. */
  const stand = (id: number, x: number, y: number) => {
    for (const things of Object.values(tiles)) { const i = things.findIndex(t => t.kind === 'creature' && t.creature.id === id); if (i >= 0) things.splice(i, 1); }
    (tiles[`${x},${y}`] ??= [item(GROUND)]).splice(1, 0, creature(id));
    people.set(id, { id, name: id === SAM ? 'Sam' : 'Eva', x, y, z: 7, health: 100 } as WorldCreature);
  };
  const datIndex = new Map(([[GROUND, DatAttr.Ground], [ROPE, DatAttr.MultiUse], [BAG, DatAttr.Container], [CHAIR, DatAttr.Rotatable], [COIN, DatAttr.Stackable]] as const)
    .map(([id, attr]) => [id, { attrs: new Map<number, boolean>([[attr, true], [DatAttr.Pickupable, true]]) } as unknown as ThingType]));
  datIndex.get(CHAIR)!.attrs.set(DatAttr.NotWalkable, true);
  world.setDatIndex(datIndex);
  const sent: number[][] = [];
  const client = { getProtocol: () => protocol, send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); } } as unknown as GameClient;
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  document.body.append(canvas);
  const onTooLate = vi.fn(), attacked = vi.fn();
  const api = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application, datIndex,
    { moveableIds: new Set([ROPE, BAG, CHAIR, COIN]), nextContainerId: () => 3, onTooLate, onCreatureTap: attacked });
  const combat = { targetId: 0, attackTarget: vi.fn(() => true), followTarget: vi.fn(() => true), nextMonster: () => null, attackNeeds: () => 'never' as const, fight: vi.fn(() => true) };
  const menu = () => openTileMenu({ world, interactions: api, combat, isMonster: () => false }, at, { by: 'mouse', x: 1, y: 1 }, () => null);
  const choose = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent!.replace(/ \(.*/, '') === label)!.click(); // Without its key.
  const bytes = (p: OutputPacket) => [...p.toUint8Array()];
  /** The player's tile is in the middle of the canvas. */
  const click = (dx: number, dy: number) => canvas.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, clientX: 400 + dx * TILE_SIZE, clientY: 300 + dy * TILE_SIZE, bubbles: true }));
  return { world, protocol, tiles, item, stand, people, sent, api, combat, menu, choose, onTooLate, attacked, bytes, click, hint: () => document.querySelector('.use-with-hint') };
}

it.each(['Use with…', 'Rotate', 'Look', 'Pick up', 'Move'])('%s never means another item of the same kind that was laid there meanwhile', label => {
  const t = setup(undefined, label === 'Rotate' ? CHAIR : ROPE);
  t.menu();
  t.tiles['51,50'][1] = t.item(label === 'Rotate' ? CHAIR : ROPE);
  t.choose(label);
  expect(t.sent).toEqual([]);
  expect(t.hint()).toBeNull();
  expect(t.onTooLate).toHaveBeenCalledOnce();
  t.api.destroy();
});

it('opens the bag it was opened for, also under a newer one that looks the same, and no other', () => {
  const t = setup(undefined, BAG);
  t.menu();
  t.tiles['51,50'].splice(1, 0, t.item(BAG));
  t.choose('Open');
  expect(t.sent).toEqual([t.bytes(t.protocol.actions.buildUseItem(at, BAG, 2, 3))]);
  t.sent.length = 0;
  t.menu();
  t.tiles['51,50'].splice(1, 1, t.item(BAG));
  t.choose('Open');
  expect(t.sent).toEqual([]);
  expect(t.onTooLate).toHaveBeenCalledOnce();
  t.api.destroy();
});

it.each([new Protocol76(), new Protocol86()])('rotates the newest of two things that turn, which lies on top', protocol => {
  const t = setup(protocol, CHAIR, CHAIR);
  t.menu();
  t.choose('Rotate');
  expect(t.sent).toEqual([t.bytes(protocol.actions.buildRotateItem(at, CHAIR, 1))]);
  t.api.destroy();
});

it('looks at the creature of the title where it stands now, at its own place there', () => {
  const t = setup(undefined, COIN);
  t.stand(SAM, 51, 50);
  t.menu();
  t.stand(SAM, 52, 50);
  t.tiles['52,50'].push(t.item(COIN));
  t.stand(EVA, 51, 50);
  t.choose('Look');
  expect(t.sent).toEqual([t.bytes(t.protocol.actions.buildLookAt({ x: 52, y: 50, z: 7 }, SAM & 0xffff, 1))]);
  t.sent.length = 0;
  // The server describes the first creature of a tile, so this one cannot be asked about.
  t.menu();
  t.stand(SAM, 51, 50);
  t.choose('Look');
  t.menu();
  t.people.delete(SAM);
  t.people.delete(EVA);
  t.choose('Look');
  expect(t.sent).toEqual([]);
  expect(t.onTooLate).toHaveBeenCalledTimes(2);
  t.api.destroy();
});

it('follows nobody who is gone, and says so', () => {
  const t = setup();
  t.stand(SAM, 51, 50);
  t.menu();
  t.people.get(SAM)!.x = 90;
  t.choose('Follow');
  expect(t.combat.followTarget).not.toHaveBeenCalled();
  expect(t.onTooLate).toHaveBeenCalledOnce();
  t.api.destroy();
});

it.each(['Move', 'Use with…'])('%s waits for its target only while the thing lies there in reach on this floor', label => {
  const arm = () => {
    const t = setup(undefined, ROPE);
    t.menu();
    t.choose(label);
    expect(t.hint()).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(t.hint()).not.toBeNull();
    return t;
  };
  for (const change of [
    (t: ReturnType<typeof setup>) => { t.world.playerZ = 8; },
    (t: ReturnType<typeof setup>) => { t.world.playerX = 40; },
    (t: ReturnType<typeof setup>) => { t.tiles['51,50'][1] = t.item(ROPE); },
  ]) {
    const later = arm();
    change(later);
    vi.advanceTimersByTime(200);
    expect(later.hint()).toBeNull();
    expect(later.onTooLate).toHaveBeenCalledOnce();
    later.api.destroy();
    document.body.replaceChildren();
    // The tap can come before the next look at it.
    const atOnce = arm();
    change(atOnce);
    atOnce.click(0, 1);
    expect(atOnce.sent).toEqual([]);
    expect(atOnce.hint()).toBeNull();
    expect(atOnce.onTooLate).toHaveBeenCalledOnce();
    atOnce.api.destroy();
    document.body.replaceChildren();
  }
});

it('keeps an aim with a carried item on another floor', () => {
  const t = setup();
  t.api.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: ROPE, stackPos: 0 });
  t.world.playerZ = 8;
  vi.advanceTimersByTime(1000);
  expect(t.api.useWithArmed).toBe(true);
  t.api.destroy();
});

it('the menu of the controller ends what a finger or the mouse still had to aim', () => {
  const t = setup(undefined, ROPE);
  t.stand(ME, 50, 50);
  Object.assign(t.people.get(ME)!, { direction: 1 });
  const controls = bindControllerWorld(new Container(), t.world, t.api, () => false, t.combat as unknown as CombatBindingHandle);
  t.menu();
  t.choose('Move');
  controls.options();
  expect(document.querySelector('.action-sheet')).not.toBeNull();
  expect(t.hint()).toBeNull();
  controls.destroy();
  t.api.destroy();
});

it('offers a trade to a player of any protocol, and to nobody else', () => {
  const from = { position: { x: 0xffff, y: 0x40, z: 0 }, thingId: ROPE, stackPos: 0 };
  for (const [protocol, id, yes] of [[new Protocol86(), SAM, true], [new Protocol86(), 0x40000001, false], [new Protocol76(), 0x10000002, true], [new Protocol76(), SAM, false]] as const) {
    const t = setup(protocol);
    t.stand(id, 51, 50);
    t.api.armTrade(from);
    t.click(1, 0);
    expect(t.sent).toEqual(yes ? [t.bytes(protocol.actions.buildRequestTrade(from.position, ROPE, 0, id))] : []);
    t.api.destroy();
    document.body.replaceChildren();
  }
});

it.each(['touch', 'mouse'])('a press by %s that began as aiming does nothing when the thing is gone before the release', by => {
  const t = setup(undefined, ROPE);
  t.stand(0x40000001, 50, 51);
  const canvas = document.querySelector('canvas')!;
  const press = (type: string, detail = 0) => canvas.dispatchEvent(new PointerEvent(type,
    { pointerId: 1, isPrimary: true, pointerType: by, button: 0, detail, clientX: 400, clientY: 300 + TILE_SIZE, bubbles: true }));
  const release = () => { press('pointerup'); if (by === 'mouse') press('click', 1); };
  t.menu();
  t.choose('Use with…');
  press('pointerdown');
  t.tiles['51,50'].splice(1, 1);
  vi.advanceTimersByTime(200);
  release();
  expect(t.attacked).not.toHaveBeenCalled();
  expect(t.sent).toEqual([]);
  // The next one is a press like any other.
  vi.advanceTimersByTime(1000);
  press('pointerdown');
  release();
  expect(t.attacked.mock.calls).toEqual([[0x40000001]]);
  expect(t.sent).toEqual([]);
  t.api.destroy();
});

describe('a trade that begins with the player', () => {
  const carried = { position: { x: 0xffff, y: 0x40, z: 0 }, thingId: ROPE, stackPos: 0 };
  function begin() {
    const t = setup();
    t.stand(SAM, 51, 50);
    let open = true;
    t.api.armPartner(SAM, 'Sam', () => open);
    vi.advanceTimersByTime(1000);
    expect(t.hint()).not.toBeNull();
    return { ...t, close: () => { open = false; } };
  }

  it('is off, without a word, once the inventory is closed, however that happened', () => {
    const t = begin();
    t.close();
    vi.advanceTimersByTime(200);
    expect(t.hint()).toBeNull();
    expect(t.onTooLate).not.toHaveBeenCalled();
    expect(t.api.offerItem(carried)).toBe(false);
    t.api.destroy();
    // Also when an item is tapped before the next look at it.
    const atOnce = begin();
    atOnce.close();
    expect(atOnce.api.offerItem(carried)).toBe(false);
    expect(atOnce.sent).toEqual([]);
    atOnce.api.destroy();
  });

  it('is off when the player goes out of sight, also when they come back', () => {
    const t = begin(), sam = t.people.get(SAM)!;
    sam.x = 90;
    vi.advanceTimersByTime(200);
    sam.x = 51;
    expect(t.hint()).toBeNull();
    expect(t.onTooLate).toHaveBeenCalledOnce();
    expect(t.api.offerItem(carried)).toBe(false);
    expect(t.sent).toEqual([]);
    t.api.destroy();
  });

  it('does not begin with somebody who has gone', () => {
    const t = setup(), trade = vi.fn(), talk = vi.fn();
    t.stand(SAM, 51, 50);
    const people = { isNpc: () => true, isPlayer: () => true, talk, trade, message: vi.fn() };
    for (const label of ['Trade…', 'Talk']) {
      t.people.get(SAM)!.x = 51;
      openCreatureMenu({ world: t.world, interactions: t.api, combat: t.combat, isMonster: () => false, people }, SAM, { by: 'mouse', x: 1, y: 1 });
      t.people.get(SAM)!.x = 90;
      t.choose(label);
    }
    expect(trade).not.toHaveBeenCalled();
    expect(talk).not.toHaveBeenCalled();
    expect(t.onTooLate).toHaveBeenCalledTimes(2);
    t.api.destroy();
  });
});

describe('Push', () => {
  function ready() {
    const t = setup();
    t.stand(SAM, 51, 50);
    for (let x = 50; x <= 52; x++) for (let y = 49; y <= 51; y++) t.tiles[x + ',' + y] ??= [t.item(GROUND)];
    t.menu();
    return t;
  }

  it('marks only empty neighbours with ground and cancels elsewhere without walking or attacking', () => {
    const t = ready();
    const marked = () => [...document.querySelectorAll<HTMLElement>('.push-target')].map(el => el.dataset.position);
    t.choose('Push');
    expect(marked()).toHaveLength(8);
    t.stand(ME, 50, 50);
    t.tiles['52,50'] = [t.item(CHAIR)];
    t.tiles['50,49'].push(t.item(CHAIR));
    delete t.tiles['52,49'];
    vi.advanceTimersByTime(100);
    expect(marked()).toEqual(['51,49,7', '50,51,7', '51,51,7', '52,51,7']);
    t.click(1, 0);
    expect([marked(), t.sent, t.attacked.mock.calls]).toEqual([[], [], []]);
    t.menu();
    t.choose('Push');
    t.click(2, 1);
    expect(t.sent).toEqual([t.bytes(t.protocol.actions.buildPush(at, 1, { x: 52, y: 51, z: 7 }))]);
    expect(marked()).toEqual([]);
    t.api.destroy();
  });

  it.each(['menu', 'aim', 'back'])('does not push after the creature walked, even away and back (%s)', when => {
    const t = ready();
    if (when !== 'menu') t.choose('Push');
    t.stand(SAM, 51, 52);
    if (when === 'back') {
      t.stand(SAM, 51, 50);
      t.people.get(SAM)!.lastMoveAt = 42;
    }
    if (when === 'menu') t.choose('Push'); else t.click(2, 0);
    expect(t.onTooLate).toHaveBeenCalledOnce();
    expect(t.hint()).toBeNull();
    expect(t.sent).toEqual([]);
    t.api.destroy();
  });
});
