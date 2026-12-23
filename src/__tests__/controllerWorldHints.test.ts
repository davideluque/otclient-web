// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { bindControllerWorld } from '../lib/gamepad/worldControls';
import type { GameWorld } from '../lib/GameWorld';
import type { InteractionsHandle, TileActions } from '../lib/jamera/interactions';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

function setup(tile: Partial<TileActions>, moving = () => false, attackTarget = vi.fn(() => true), followTarget = vi.fn(() => true)) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const root = new Container();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0,
    getCreature: () => ({direction: 1}), onChange: vi.fn() } as unknown as GameWorld;
  const interactions = { describeTile: () => ({inReach:true, ...tile}), useTile: () => true } as unknown as InteractionsHandle;
  const controls = bindControllerWorld(root, world, interactions, id => id === 42,
    {attackTarget, followTarget} as unknown as CombatBindingHandle, undefined, moving);
  function frame(now: number, held = false, highlight = false) {
    clock.mockReturnValue(now);
    return controls.update(true, () => 'R3', held, highlight, now);
  }
  return {controls, frame, root};
}

it('waits 300 ms after the last rendered motion frame, including a glide after releasing input', () => {
  let moving = true;
  const {controls, frame} = setup({sceneryPrompt: true, use:'open', creatureId:null}, () => moving);
  expect(frame(50, true)).toBe('');
  expect(frame(600)).toBe('');
  moving = false;
  expect(frame(899)).toBe('');
  expect(frame(900)).toBe('R3 · Open');
  expect(frame(901, true)).toBe('');
  controls.destroy();
});

it('names the attack R3 will make on a monster', () => {
  const {controls, frame} = setup({creatureId:42, sceneryPrompt:true, use:'open'});
  expect(frame(1000)).toBe('R3 · Attack');
  controls.destroy();
});

it.each([{canPickUp:true}, {canUseWith:true}])('keeps the settled prompt silent for a hold-only loose item', tile => {
  const {controls, frame} = setup(tile as Partial<TileActions>);
  expect(frame(1000)).toBe('');
  controls.destroy();
});

it('describes a walk-on staircase without offering a use action', () => {
  const {controls, frame} = setup({walkOnTransition:'stairs', creatureId:null});
  expect(frame(300)).toBe('Walk onto stairs');
  expect(controls.use()).toBe('Nothing to do here');
  controls.destroy();
});

it.each([[{creatureId:42}, 'R3 · Attack'], [{canPickUp:true}, ''], [{canUseWith:true}, '']] as const)(
  'keeps quiet about stairs under a competing interaction', (tile, prompt) => {
  const {controls, frame} = setup({walkOnTransition:'stairs', ...tile});
  expect(frame(900)).toBe(prompt);
  controls.destroy();
});

it('restarts each action flash even with the continuous outline turned on', () => {
  const {controls, frame, root} = setup({sceneryPrompt:true, use:'use', useVerb:'Use', creatureId:null});
  frame(400, false, true);
  controls.use();
  const pulse = root.getChildByLabel('Controller interaction flash')!;
  frame(500, false, true);
  expect(pulse.alpha).toBeLessThan(1);
  // A quick second press is the same press: no second use, no new pulse.
  controls.use();
  expect(pulse.alpha).toBeLessThan(1);
  frame(1050, false, true);
  controls.use();
  expect(pulse.alpha).toBe(1);
  frame(1230, false, true);
  expect(pulse.visible).toBe(false);
  expect(root.getChildByLabel('Controller interaction tile')?.visible).toBe(true);
  controls.destroy();
});

it.each([false, true])('flashes a monster tile only when combat accepts the action (%s)', accepted => {
  const attack = vi.fn(() => accepted);
  const {controls, root} = setup({creatureId:42}, undefined, attack);
  controls.use();
  expect(attack).toHaveBeenCalledWith(42);
  expect(root.getChildByLabel('Controller interaction flash')?.visible).toBe(accepted);
  controls.destroy();
});

const sheetLabels = () => [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);

it.each([[42, true], [43, true]])('offers Follow for any creature id %i on the tile (monster or not)', (id) => {
  const followTarget = vi.fn(() => true);
  const {controls} = setup({creatureId:id}, () => false, undefined, followTarget);
  controls.options();
  expect(sheetLabels()).toContain('Follow');
  (document.querySelector('.action-sheet button:nth-last-child(2)') as HTMLButtonElement).click();
  expect(followTarget).toHaveBeenCalledWith(id);
  controls.destroy();
});

it('hides Follow when no creature stands on the aimed tile', () => {
  const {controls} = setup({creatureId:null, canLook:true});
  controls.options();
  expect(sheetLabels()).not.toContain('Follow');
  document.body.replaceChildren();
  controls.destroy();
});

it('offers Rotate only when the aimed tile reports a rotatable item', () => {
  const {controls} = setup({creatureId:null, canRotate:true});
  controls.options();
  expect(sheetLabels()).toContain('Rotate');
  document.body.replaceChildren();
  const plain = setup({creatureId:null, canLook:true});
  plain.controls.options();
  expect(sheetLabels()).not.toContain('Rotate');
  controls.destroy();
  plain.controls.destroy();
});

/** World stub whose tiles can change between frames; front is east (101,100). */
function live(tiles: Record<string, Partial<TileActions>>, targetId = 0) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0, tileRevision: 0, creatureRevision: 0, playerCreatureId: 1,
    getCreature: (id: number) => id === 1 ? {direction: 1} : id === 77 ? {name: 'Sam'} : undefined,
    getTile: () => undefined, onChange: vi.fn() } as unknown as GameWorld & {tileRevision: number};
  const describe = (p: {x:number;y:number}) => ({inReach:true, use:null, canPickUp:false, canUseWith:false, canLook:true,
    creatureId:null, ...tiles[p.x + ',' + p.y]}) as TileActions;
  const useTile = vi.fn(() => true), lookAtTile = vi.fn(() => true), attackTarget = vi.fn(() => true);
  const interactions = { describeTile: describe, useTile, lookAtTile } as unknown as InteractionsHandle;
  const combat = {attackTarget, targetId};
  const controls = bindControllerWorld(new Container(), world, interactions, id => id === 42,
    combat as unknown as CombatBindingHandle, undefined, undefined, undefined, id => id === 5);
  const frame = (now: number) => { clock.mockReturnValue(now); return controls.update(true, () => 'R3', false, false, now); };
  const at = (now: number) => clock.mockReturnValue(now);
  return {controls, world, tiles, frame, at, useTile, lookAtTile, attackTarget, combat};
}

it('acts with the same decision the prompt names, for every kind of verb', () => {
  const cases: [Partial<TileActions>, string, 'useTile' | 'lookAtTile' | 'attackTarget'][] = [
    [{use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}}, 'R3 · Open', 'useTile'],
    [{use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}}, 'R3 · Climb', 'useTile'],
    [{use:'use', useVerb:'Eat', useTarget:{thingId:9, stackPos:1}}, 'R3 · Eat', 'useTile'],
    [{use:'use', readable:true}, 'R3 · Read', 'lookAtTile'],
    [{use:'use'}, 'R3 · Look', 'lookAtTile'],
    [{creatureId:42}, 'R3 · Attack', 'attackTarget'],
  ];
  for (const [front, prompt, sent] of cases) {
    const t = live({'101,100': front});
    expect(t.frame(400)).toBe(prompt);
    t.controls.use();
    for (const fn of ['useTile', 'lookAtTile', 'attackTarget'] as const) expect(t[fn]).toHaveBeenCalledTimes(fn === sent ? 1 : 0);
    t.controls.destroy();
    vi.restoreAllMocks();
  }
});

it('sends nothing when the tile changed after the prompt was drawn, then follows the new prompt', () => {
  const t = live({'101,100': {use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}}});
  expect(t.frame(400)).toBe('R3 · Open');
  t.tiles['101,100'] = {use:'use', useVerb:'Eat', useTarget:{thingId:12, stackPos:1}};
  t.world.tileRevision++;
  t.at(450);
  expect(t.controls.use()).toBe('');
  expect(t.useTile).not.toHaveBeenCalled();
  expect(t.frame(500)).toBe('R3 · Eat');
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledTimes(1);
  t.controls.destroy();
});

it('treats a quick double press as one action, so food is eaten once and a corpse is not closed again', () => {
  const t = live({'101,100': {use:'use', useVerb:'Eat', useTarget:{thingId:12, stackPos:1}}});
  t.frame(400);
  t.controls.use();
  t.at(700);
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledTimes(1);
  t.at(1100);
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledTimes(2);
  t.controls.destroy();
});

it('talks to a faced NPC by name and never to a player', () => {
  const t = live({'101,100': {creatureId:77}});
  expect(t.frame(400)).toBe('R3 · Talk to Sam');
  const talk = vi.fn();
  t.controls.use(talk);
  expect(talk).toHaveBeenCalledWith('Sam');
  t.controls.destroy();
  vi.restoreAllMocks();
  const player = live({'101,100': {creatureId:5}});
  expect(player.frame(400)).toBe('');
  expect(player.controls.use(talk)).toBe('Nothing to do here');
  expect(talk).toHaveBeenCalledTimes(1);
  player.controls.destroy();
});

it('climbs instead of attacking when the faced monster is already the target', () => {
  const tiles = {'101,100': {creatureId:42}, '100,100': {use:'use' as const, useVerb:'Climb' as const, useTarget:{thingId:9, stackPos:1}}};
  const fresh = live(tiles);
  expect(fresh.frame(400)).toBe('R3 · Attack');
  fresh.controls.destroy();
  vi.restoreAllMocks();
  const fighting = live(tiles, 42);
  expect(fighting.frame(400)).toBe('R3 · Climb');
  fighting.controls.use();
  expect(fighting.useTile).toHaveBeenCalledWith({x:100,y:100,z:7}, expect.any(Function));
  expect(fighting.attackTarget).not.toHaveBeenCalled();
  fighting.controls.destroy();
});

it('offers the other tile’s action on hold: a door in front keeps Climb underfoot reachable', () => {
  const t = live({'101,100': {use:'use', useVerb:'Open', useTarget:{thingId:8, stackPos:1}},
    '100,100': {use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}}});
  expect(t.frame(400)).toBe('R3 · Open');
  t.controls.options();
  expect(sheetLabels()).toEqual(expect.arrayContaining(['Open', 'Look', 'Climb underfoot']));
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Climb underfoot')!.click();
  expect(t.useTile).toHaveBeenCalledWith({x:100,y:100,z:7}, expect.any(Function));
  t.controls.destroy();
});

// #713 review fixes.
const ladderUnder = {'100,100': {use:'use' as const, useVerb:'Climb' as const, useTarget:{thingId:9, stackPos:1}}};

it('acts on the decision captured when R3 went down, not one that appeared before release', () => {
  const t = live({'101,100': {creatureId:42}, ...ladderUnder}, 42);
  expect(t.frame(400)).toBe('R3 · Climb');
  t.controls.press();
  t.combat.targetId = 0;              // the target died between press and release
  expect(t.frame(450)).toBe('R3 · Attack');
  t.at(460);
  t.controls.use();
  expect(t.attackTarget).not.toHaveBeenCalled();
  expect(t.useTile).not.toHaveBeenCalled();
  t.at(1200);
  t.controls.press();
  t.controls.use();
  expect(t.attackTarget).toHaveBeenCalledWith(42);
  t.controls.destroy();
});

it('a hold-menu Use does nothing once the object it named has changed', () => {
  const t = live({'101,100': {use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}}});
  t.frame(400);
  t.controls.options();
  t.tiles['101,100'] = {use:'use', useVerb:'Eat', useTarget:{thingId:12, stackPos:1}};
  t.world.tileRevision++;
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Open')!.click();
  expect(t.useTile).not.toHaveBeenCalled();
  t.controls.destroy();
});

it('R3 on the monster already attacked keeps attacking; only hold offers Stop attack', () => {
  const t = live({'101,100': {creatureId:42}}, 42);
  expect(t.frame(400)).toBe('R3 · Attack');
  t.controls.use();
  expect(t.attackTarget).not.toHaveBeenCalled();
  t.controls.options();
  expect(sheetLabels()).toContain('Stop attack');
  expect(sheetLabels()).not.toContain('Attack');
  t.controls.destroy();
});

it('eats one item per quick double press even when the next food is a different item', () => {
  const t = live({'101,100': {use:'use', useVerb:'Eat', useTarget:{thingId:12, stackPos:1}}});
  t.frame(400);
  t.controls.use();
  t.tiles['101,100'] = {use:'use', useVerb:'Eat', useTarget:{thingId:13, stackPos:1}};
  t.world.tileRevision++;
  t.frame(500);
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledTimes(1);
  t.controls.destroy();
});

it('Stop attack chosen after the server already dropped the target does not attack again', () => {
  const t = live({'101,100': {creatureId:42}}, 42);
  t.frame(400);
  t.controls.options();
  t.combat.targetId = 0; // the server cancelled the target while the menu was open
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Stop attack')!.click();
  expect(t.attackTarget).not.toHaveBeenCalled();
  t.controls.destroy();
});
