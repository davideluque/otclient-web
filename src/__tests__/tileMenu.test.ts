// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { GameWorld } from '../lib/GameWorld';
import type { InteractionsHandle, TileActions } from '../lib/jamera/interactions';
import { creatureMenu, openCreatureMenu, openTileMenu, type TileMenuHost } from '../lib/jamera/tileMenu';
import type { PartyHost } from '../lib/partyActions';
import type { AttackNeeds } from '../lib/combat/playerAttack';

afterEach(() => document.body.replaceChildren());

const at = { x: 101, y: 100, z: 7 };
const RAT = 42, SAM = 43, FRIEND = 5;
const LADDER = { id: 9 }, BODY = { id: 8 };
const everything: Partial<TileActions> = { use: 'use', useVerb: 'Climb', useTarget: { thingId: 9, stackPos: 1 }, body: { thingId: 8, stackPos: 2 },
  canPickUp: true, canUseWith: true, canRotate: true, canLook: true,
  items: { use: LADDER, useWith: LADDER, rotate: LADDER, look: LADDER } };

function setup(tile: Partial<TileActions>, by: 'finger' | 'mouse' = 'finger', browseField?: InteractionsHandle['browseField']) {
  const now: Partial<TileActions> = { inReach: true, creatureId: null, ...tile };
  const item = { position: at, thingId: 8, stackPos: 2, count: 4, item: BODY };
  const interactions = {
<<<<<<< HEAD
    browseField, describeTile: () => now, containersOn: () => [item], floorItem: () => now.canPickUp ? item : null,
=======
    describeTile: () => now, containersOn: () => [item], floorItem: () => now.canMove || now.canPickUp ? item : null,
>>>>>>> origin/reconnect-fight-bags
    useTile: vi.fn(() => true), openThing: vi.fn(() => true), moveFloorItem: vi.fn(() => true), armMove: vi.fn(), tooLate: vi.fn(),
  };
  const creature = { id: tile.creatureId, name: 'cave rat', z: 7, health: 100 };
  const world = { playerZ: 7, getCreature: () => creature, canSee: () => true } as unknown as GameWorld;
  const combat = { targetId: 0, attackTarget: vi.fn(), followTarget: vi.fn(() => true), attackNeeds: vi.fn((): AttackNeeds => 'hold'), fight: vi.fn(() => true) };
  const party = { party: { buildInvite: (id: number) => ['invite', id] }, isPlayerId: (id: number) => id === FRIEND, selfShield: () => undefined, send: vi.fn() };
  const host: TileMenuHost = { world, interactions: interactions as unknown as InteractionsHandle, combat, isMonster: id => id === RAT, party: party as unknown as PartyHost };
  const sheet = openTileMenu(host, at, { by, x: 1, y: 1 }, id => id === 8 ? 'dead rat' : null);
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('.action-sheet .gp-list button')];
  return { host, sheet, now, interactions, combat, party, creature, item, title: document.querySelector('.action-sheet .title')?.textContent,
    labels: buttons.map(button => button.textContent), choose: (label: string) => buttons.find(button => button.textContent === label)!.click() };
}

it('puts what is done most first and Look last for a finger, and Look first for the mouse, with its key', () => {
  const rest = ['Climb', 'Open', 'Pick up', 'Move', 'Use with…', 'Rotate'];
  expect(setup(everything).labels).toEqual([...rest, 'Look']);
  document.body.replaceChildren();
  expect(setup(everything, 'mouse').labels).toEqual(['Look (Shift)', ...rest]);
});

<<<<<<< HEAD
it.each(['mouse', 'finger'] as const)('offers a field beside Look only for a loose item (%s)', by => {
  const browse = vi.fn(() => true);
  const menu = setup({ canPickUp: true, canLook: true }, by, browse);
  expect(menu.labels).toEqual(by === 'mouse'
    ? ['Look (Shift)', 'Pick up', 'Move', 'What lies here']
    : ['Pick up', 'Move', 'What lies here', 'Look']);
  menu.choose('What lies here');
  expect(browse).toHaveBeenCalledExactlyOnceWith(at);
  expect(setup({ canLook: true }, by, browse).labels).not.toContain('What lies here');
});

it('keeps creature actions before Pick up and Move for touch and mouse', () => {
=======
it('keeps creature actions before Pick up and Move, and has no Push while something loose lies there', () => {
>>>>>>> origin/reconnect-fight-bags
  const tile = { creatureId: RAT, canPickUp: true, canLook: true };
  expect(setup(tile).labels).toEqual(['Attack', 'Follow', 'Pick up', 'Move', 'Look']);
  document.body.replaceChildren();
  expect(setup(tile, 'mouse').labels).toEqual(['Look (Shift)', 'Attack (Alt)', 'Follow', 'Pick up', 'Move']);
});

it('names the key for an attack only where the key does it', () => {
  expect(setup({ creatureId: RAT, canLook: true }, 'mouse').labels).toEqual(['Look (Shift)', 'Attack (Alt)', 'Follow', 'Push']);
  document.body.replaceChildren();
  const { host, combat } = setup({ creatureId: FRIEND, canLook: true });
  const people = { isNpc: () => false, isPlayer: () => true, talk: vi.fn(), message: vi.fn(), trade: vi.fn() };
  const labels = () => {
    document.body.replaceChildren();
    const { el } = openTileMenu({ ...host, people }, at, { by: 'mouse', x: 1, y: 1 }, () => null)!;
    return [...el.querySelectorAll('.gp-list button')].map(button => button.textContent).filter(label => label?.startsWith('Attack'));
  };
  expect(labels()).toEqual(['Attack']); // Secure mode is on: only holding this does it.
  combat.attackNeeds.mockReturnValue('press');
  expect(labels()).toEqual(['Attack (Alt)']);
});

it('says what it is about', () => {
  expect(setup({ canLook: true, canPickUp: true }).title).toBe('Dead rat');
  document.body.replaceChildren();
  expect(setup({ canLook: true, creatureId: RAT }).title).toBe('Cave rat');
  document.body.replaceChildren();
  expect(setup({ canLook: true }).title).toBe('Tile actions');
});

it('offers only what goes there, and no menu where nothing does', () => {
  expect(setup({ ...everything, inReach: false, canPickUp: false, canUseWith: false, canRotate: false }).labels).toEqual(['Look']);
  document.body.replaceChildren();
  expect(setup({}).sheet).toBeNull();
  expect(document.querySelector('.action-sheet')).toBeNull();
});

it('with a controller attacks only monsters here; players get Follow and party', () => {
  expect(setup({ creatureId: RAT, canLook: true }).labels).toEqual(['Attack', 'Follow', 'Push', 'Look']);
  document.body.replaceChildren();
  expect(setup({ creatureId: SAM, canLook: true }).labels).toEqual(['Follow', 'Push', 'Look']);
  document.body.replaceChildren();
  const friend = setup({ creatureId: FRIEND, canLook: true });
  expect(friend.labels).toEqual(['Follow', 'Push', 'Invite to party', 'Look']);
  friend.choose('Invite to party');
  expect(friend.party.send).toHaveBeenCalledWith(['invite', FRIEND]);
  // With a controller a player is attacked from the Battle list.
  expect(friend.labels.join()).not.toContain('ttack');
});

it('gives a player and an NPC what goes with people, also from their tile', () => {
  const { host, creature, combat } = setup({ creatureId: FRIEND, canLook: true });
  combat.attackNeeds.mockReturnValue('never');
  document.body.replaceChildren();
  const people = { isNpc: (id: number) => id === SAM, isPlayer: (id: number) => id === FRIEND, talk: vi.fn(), message: vi.fn(), trade: vi.fn() };
  const labels = (id: number) => creatureMenu({ ...host, people }, id)!.actions.map(action => action.label);
  expect(labels(FRIEND)).toEqual(['Follow', 'Push', 'Invite to party', 'Trade…', 'Message', 'Look']);
  expect(labels(SAM)).toEqual(['Talk', 'Follow', 'Push', 'Look']);
  expect(labels(RAT)).toEqual(['Attack', 'Follow', 'Push', 'Look']);
  // The tile has the same entries, with its own Look last.
  const tile = openTileMenu({ ...host, people }, at, { by: 'finger', x: 1, y: 1 }, () => null)!;
  expect([...tile.el.querySelectorAll('.gp-list button')].map(button => button.textContent)).toEqual(labels(FRIEND));
  tile.close();

  creature.name = 'Alice';
  const choose = (id: number, label: string) => {
    openCreatureMenu({ ...host, people }, id, { by: 'mouse', x: 1, y: 1 });
    expect(document.querySelector('.action-sheet .title')?.textContent).toBe('Alice');
    [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(button => button.textContent === label)!.click();
  };
  choose(FRIEND, 'Trade…');
  expect(people.trade).toHaveBeenCalledExactlyOnceWith(FRIEND, 'Alice');
  choose(FRIEND, 'Message');
  expect(people.message).toHaveBeenCalledExactlyOnceWith('Alice');
  choose(SAM, 'Talk');
  expect(people.talk).toHaveBeenCalledExactlyOnceWith({ id: SAM, name: 'Alice' });
});

it('means the creature it was opened on, also after a step, but not on another floor', () => {
  const walked = setup({ creatureId: RAT });
  walked.now.creatureId = null;
  walked.choose('Attack');
  expect(walked.combat.attackTarget).toHaveBeenCalledExactlyOnceWith(RAT);
  document.body.replaceChildren();
  const gone = setup({ creatureId: RAT });
  gone.creature.z = 8;
  gone.choose('Follow');
  expect(gone.combat.followTarget).not.toHaveBeenCalled();
});

it('means the player by name: somebody else with the same id is too late', () => {
  const { host, combat, interactions, creature } = setup({ creatureId: FRIEND, canLook: true });
  document.body.replaceChildren();
  const people = { isNpc: () => false, isPlayer: (id: number) => id === FRIEND, talk: vi.fn(), message: vi.fn(), trade: vi.fn() };
  combat.attackNeeds.mockReturnValue('press');
  for (const label of ['Attack', 'Follow', 'Trade…']) {
    creature.name = 'Anna';
    const menu = creatureMenu({ ...host, people }, FRIEND)!;
    creature.name = 'Ben';
    menu.actions.find(action => action.label === label)!.onSelect();
  }
  expect([combat.fight, combat.followTarget, people.trade].map(run => run.mock.calls.length)).toEqual([0, 0, 0]);
  expect(interactions.tooLate).toHaveBeenCalledTimes(3);
});

it('never stops an attack that began while the menu was open', () => {
  const t = setup({ creatureId: RAT });
  t.combat.targetId = RAT;
  t.choose('Attack');
  expect(t.combat.attackTarget).not.toHaveBeenCalled();
});

it('uses the very thing it named, and says when that is no longer possible', () => {
  const t = setup(everything);
  t.choose('Climb');
  expect(t.interactions.useTile).toHaveBeenCalledExactlyOnceWith(at, undefined, LADDER);
  expect(t.interactions.tooLate).not.toHaveBeenCalled();
  document.body.replaceChildren();
  const moved = setup(everything);
  moved.interactions.useTile.mockReturnValue(false);
  moved.choose('Climb');
  expect(moved.interactions.tooLate).toHaveBeenCalledOnce();
});

it('offers Move without Pick up for a body too big to carry', () => {
  const t = setup({ use: 'open', canMove: true, canPickUp: false, canLook: true });
  expect(t.labels).toEqual(['Open', 'Move', 'Look']);
  t.choose('Move');
  expect(t.interactions.armMove).toHaveBeenCalledExactlyOnceWith(t.item);
});

it('picks up and moves the whole pile it was opened on', () => {
  const t = setup(everything);
  t.choose('Pick up');
  expect(t.interactions.moveFloorItem).toHaveBeenCalledExactlyOnceWith(t.item, { x: 0xffff, y: 3, z: 0 });
  document.body.replaceChildren();
  const moving = setup(everything);
  moving.choose('Move');
  expect(moving.interactions.armMove).toHaveBeenCalledExactlyOnceWith(moving.item);
});

it('offers an attack on a player on its own, never first, held while secure mode protects them', () => {
  vi.useFakeTimers();
  const { host, combat, interactions } = setup({ creatureId: FRIEND, canLook: true });
  document.body.replaceChildren();
  const people = { isNpc: (id: number) => id === SAM, isPlayer: (id: number) => id === FRIEND, talk: vi.fn(), message: vi.fn(), trade: vi.fn() };
  const open = (lookFirst = false) => {
    openCreatureMenu({ ...host, people }, FRIEND, { by: 'mouse', x: 1, y: 1 }, lookFirst);
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.action-sheet .gp-list button')];
    return { labels: buttons.map(button => button.textContent), attack: buttons.find(button => button.textContent?.startsWith('Attack'))! };
  };
  const shown = open();
  expect(shown.labels).toEqual(['Follow', 'Push', 'Invite to party', 'Trade…', 'Message', 'Attack', 'Look']);
  shown.attack.dispatchEvent(new PointerEvent('pointerdown'));
  vi.advanceTimersByTime(900);
  shown.attack.dispatchEvent(new PointerEvent('pointerup'));
  shown.attack.click();
  vi.advanceTimersByTime(5000);
  expect(combat.fight).not.toHaveBeenCalled();
  expect(shown.attack.textContent).toContain('Hold to attack');
  shown.attack.dispatchEvent(new PointerEvent('pointerdown'));
  vi.advanceTimersByTime(1000);
  expect(combat.fight).toHaveBeenCalledExactlyOnceWith(FRIEND, true);
  expect(document.querySelector('.action-sheet')).toBeNull();

  combat.attackNeeds.mockReturnValue('press'); // They attacked me first, or secure mode is off.
  open().attack.click();
  expect(combat.fight).toHaveBeenLastCalledWith(FRIEND, false);
  expect(open(true).labels).toEqual(['Look', 'Follow', 'Push', 'Invite to party', 'Trade…', 'Message', 'Attack']);
  document.body.replaceChildren();
  combat.attackNeeds.mockReturnValue('never');
  expect(open().labels.join()).not.toContain('Attack');
  document.body.replaceChildren();
  combat.targetId = FRIEND;
  expect(open().labels[0]).toBe('Stop attack');
  expect(interactions.tooLate).not.toHaveBeenCalled();
  vi.useRealTimers();
});

it('offers the loot action before Look for a loose item, never for a creature or a fixed tile', () => {
  const { host, now, sheet, item } = setup({ canLook: true, canPickUp: true });
  sheet?.close();
  const toggle = vi.fn();
  host.lootAction = id => ({ label: 'Never loot this', onSelect: () => toggle(id) });
  const open = () => openTileMenu(host, at, { by: 'mouse', x: 1, y: 1 }, () => 'apple')!;
  const labels = () => [...document.querySelectorAll('.action-sheet .gp-list button')].map(b => b.textContent);
  const menu = open();
  expect(labels()).toEqual(['Pick up', 'Move', 'Never loot this', 'Look (Shift)']);
  menu.el.querySelectorAll<HTMLButtonElement>('.gp-list button')[2].click();
  expect(toggle).toHaveBeenCalledExactlyOnceWith(item.thingId);
  now.creatureId = RAT;
  const creature = open();
  expect(labels()).not.toContain('Never loot this');
  creature.close();
  now.creatureId = null;
  now.canPickUp = false;
  const floor = open();
  expect(labels()).toEqual(['Look (Shift)']);
  floor.close();
});
