// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { bindControllerWorld } from '../lib/gamepad/worldControls';
import type { GameWorld } from '../lib/GameWorld';
import type { FloorItem, InteractionsHandle, TileActions } from '../lib/jamera/interactions';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { Spot } from '../lib/npcNearby';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

/** The player's own bindings; tests about the hold name it too. */
const r3 = (binding: string) => binding === 'action:use' ? 'R3' : '';
const withHold = (binding: string) => r3(binding) || 'Hold R3';

function setup(tile: Partial<TileActions>, moving = () => false, attackTarget = vi.fn(() => true), followTarget = vi.fn(() => true), direction = 1) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const root = new Container();
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0,
    getCreature: () => ({direction, z:7, health:100}), canSee: () => true, getAllCreatures: () => [], onChange: vi.fn() } as unknown as GameWorld;
  const interactions = { floorItem: () => null, describeTile: () => ({inReach:true, ...tile}), useTile: () => true, containersOn: () => [], cancelArmed() {}, tooLate() {} } as unknown as InteractionsHandle;
  const controls = bindControllerWorld(root, world, interactions, id => id === 42,
    {nextMonster: () => null, attackTarget, followTarget} as unknown as CombatBindingHandle, undefined, moving);
  function frame(now: number, held = false) {
    clock.mockReturnValue(now);
    return controls.update(true, r3, held, now);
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

it('counts an attack only while the named attacker is in view on this floor', () => {
  const creatures: Array<{id: number; z: number; name: string; health: number}> =
    [{id:1, z:7, name:'Me', health:100}, {id:2, z:7, name:'Trinity', health:100}];
  let inView = true;
  const world = { playerX:100, playerY:100, playerZ:7, playerCreatureId:1, getCreature: () => ({direction:1}),
    isNpc: (id: number) => id === 70, getAllCreatures: () => creatures, canSee: () => inView, onChange: vi.fn() } as unknown as GameWorld;
  const controls = bindControllerWorld(new Container(), world, {describeTile: () => ({})} as unknown as InteractionsHandle, id => id === 42,
    {nextMonster: () => null} as unknown as CombatBindingHandle, undefined, undefined, undefined, id => id < 10);
  // A bystander in town does not turn the poison of a snake far away into an attack.
  expect(controls.enemyInView('a snake')).toBeNull();
  expect(controls.enemyInView('Trinity')).toBe(2);
  expect(controls.enemyInView('Me')).toBeNull();
  creatures[2] = {id:42, z:8, name:'Snake', health:100};
  expect(controls.enemyInView('a snake')).toBeNull();
  creatures[2].z = 7;
  expect(controls.enemyInView('a snake')).toBe(42);
  inView = false;
  expect(controls.enemyInView('a snake')).toBeNull();
  inView = true;
  creatures[2].health = 0;
  expect(controls.enemyInView('a snake')).toBeNull();
  creatures[3] = {id:70, z:7, name:'Sam', health:100};
  expect(controls.enemyInView('Sam')).toBeNull();
  controls.destroy();
});

it('names the body even with a monster on it', () => {
  const {controls, frame} = setup({creatureId:42, sceneryPrompt:true, use:'open'});
  expect(frame(1000)).toBe('R3 · Open');
  controls.destroy();
});

it.each([[{canPickUp:true}, 'R3 · Pick up\nHold: Battle list'], [{canUseWith:true}, 'Hold R3 · then Top: Use with…'], [{use:'use', useVerb:'Climb'}, 'R3 · Climb\nHold: Battle list']] as const)(
  'with somebody around, holding opens the Battle list, and the menu of the tile is one press further', (tile, line) => {
  const {controls} = setup(tile as Partial<TileActions>);
  let anybody = true;
  controls.listWith(() => anybody);
  const bound = (binding: string) => binding === 'action:tile-options' ? '' : withHold(binding);
  expect(controls.update(true, bound, false, 1000)).toBe(line);
  anybody = false;
  expect(controls.update(true, bound, false, 1100)).toBe(line.replace('then Top: ', '').replace('Battle list', 'more'));
  controls.destroy();
});

it.each([[{canPickUp:true}, 'R3 · Pick up\nHold: more'], [{canUseWith:true}, 'Hold R3 · Use with…'], [{use:'use', useVerb:'Climb'}, 'R3 · Climb\nHold: more']] as const)(
  'says what a long press does', (tile, line) => {
  const {controls} = setup(tile as Partial<TileActions>);
  expect(controls.update(true, withHold, false, 1000)).toBe(line);
  // On another button the hold names it.
  expect(controls.update(true, binding => r3(binding) || 'Hold L3', false, 1000)).toContain('Hold L3 · ');
  controls.destroy();
});

it('describes a walk-on staircase without offering a use action', () => {
  const {controls, frame} = setup({walkOnTransition:'stairs', creatureId:null});
  expect(frame(300)).toBe('Walk onto stairs');
  expect(controls.use()).toBe('Nothing to do here');
  controls.destroy();
});

it.each([[{creatureId:42}, 'Walk onto stairs'], [{canPickUp:true}, 'R3 · Pick up'], [{canUseWith:true}, '']] as const)(
  'keeps quiet about stairs under a competing interaction', (tile, prompt) => {
  const {controls, frame} = setup({walkOnTransition:'stairs', ...tile});
  expect(frame(900)).toBe(prompt);
  controls.destroy();
});

it('marks the tile it tried for half a second, fainter when there was nothing to do', () => {
  const {controls, frame, root} = setup({sceneryPrompt:true, use:'use', useVerb:'Use', creatureId:null});
  const mark = root.getChildByLabel('Controller interaction flash')!;
  frame(400);
  expect(mark.visible).toBe(false);
  controls.use();
  expect([mark.visible, mark.alpha]).toEqual([true, 1]);
  frame(650);
  expect(mark.alpha).toBeCloseTo(.5);
  // A quick second press is the same press: no second use, no new mark.
  controls.use();
  expect(mark.alpha).toBeCloseTo(.5);
  frame(1050);
  expect(mark.visible).toBe(false);
  controls.use();
  expect(mark.alpha).toBe(1);
  controls.destroy();
  vi.restoreAllMocks();
  const nothing = setup({use:null, creatureId:null});
  nothing.frame(400);
  nothing.controls.use();
  const faint = nothing.root.getChildByLabel('Controller interaction flash')!;
  expect(faint.visible).toBe(true);
  expect(faint.alpha).toBeLessThan(.5);
  nothing.controls.destroy();
});

it('a press never attacks a monster in front', () => {
  const attack = vi.fn(() => true);
  const {controls} = setup({creatureId:42}, undefined, attack);
  expect(controls.use()).toBe('Nothing to do here');
  expect(attack).not.toHaveBeenCalled();
  controls.destroy();
});

const sheetLabels = () => [...document.querySelectorAll('.action-sheet button')].map(b => b.textContent);

it.each([[42, true], [43, true]])('offers Follow for any creature id %i on the tile (monster or not)', (id) => {
  const followTarget = vi.fn(() => true);
  const {controls} = setup({creatureId:id}, () => false, undefined, followTarget);
  controls.options();
  expect(sheetLabels()).toContain('Follow');
  expect(sheetLabels()).toContain('Push');
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Follow')!.click();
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
function live(tiles: Record<string, Partial<TileActions>>, targetId = 0, creatures: Spot[] = [], containerOpened?: () => void) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const sam = {id:77, name:'Sam', x:101, y:100, z:7};
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0, tileRevision: 0, creatureRevision: 0, playerCreatureId: 1,
    getCreature: (id: number) => id === 1 ? {direction: 1} : creatures.find(c => c.id === id) ?? (id === 77 ? sam : undefined),
    isNpc: (id: number) => id === 77 || id === 78, getAllCreatures: () => creatures,
    getTile: () => undefined, onChange: vi.fn() } as unknown as GameWorld & {tileRevision: number; creatureRevision: number};
  const describe = (p: {x:number;y:number}) => ({inReach:true, use:null, canPickUp:false, canUseWith:false, canLook:true,
    creatureId:null, ...tiles[p.x + ',' + p.y]}) as TileActions;
  const useTile = vi.fn(() => true), lookAtTile = vi.fn(() => true), attackTarget = vi.fn(() => true);
  const openThing = vi.fn(() => true), tooLate = vi.fn();
  const containersOn = (position: {x:number; y:number; z:number}) => { const {use, useTarget, body} = describe(position);
    return [use === 'open' ? useTarget : null, body].flatMap(thing => thing ? [{...thing, position, item:{id:thing.thingId}}] : []); };
  const moveFloorItem = vi.fn(() => true);
  const floorItem = (position: FloorItem['position']) => ({ position, thingId: 99, item: { id: 99 }, count: 1, stackPos: 2 });
  const interactions = { floorItem, moveFloorItem, describeTile: describe, useTile, lookAtTile, containersOn, openThing, cancelArmed() {}, tooLate } as unknown as InteractionsHandle;
  const combat = {attackTarget, targetId, nextMonster: () => null};
  const controls = bindControllerWorld(new Container(), world, interactions, id => id === 42,
    combat as unknown as CombatBindingHandle, containerOpened, undefined, undefined, id => id === 5,
    id => id === 50 ? 'Rope' : id === 51 ? 'Gold' : null);
  const frame = (now: number) => { clock.mockReturnValue(now); return controls.update(true, r3, false, now); };
  const at = (now: number) => clock.mockReturnValue(now);
  return {controls, world, tiles, frame, at, moveFloorItem, useTile, lookAtTile, openThing, tooLate, attackTarget, combat};
}

const rope: FloorItem = {canPickUp:true,position:{x:101,y:100,z:7}, thingId:50, item:{id:50}, stackPos:1, count:1};
const gold: FloorItem = {...rope, thingId:51, item:{id:51, count:37}, count:37};

it('takes the top item once and waits for a later press to take the whole pile below', () => {
  const t = live({'101,100': {canPickUp:true, pickupTarget:rope}});
  const pack = {x:0xffff,y:3,z:0};
  expect(t.frame(400)).toBe('R3 · Pick up: Rope');
  t.controls.press();
  t.controls.use();
  expect(t.moveFloorItem).toHaveBeenCalledExactlyOnceWith(rope, pack);
  t.tiles['101,100'] = {canPickUp:true, pickupTarget:gold};
  t.world.tileRevision++;
  expect(t.frame(999)).toBe('R3 · Pick up: Gold');
  t.controls.press();
  t.controls.use();
  expect(t.moveFloorItem).toHaveBeenCalledOnce();
  t.frame(1000);
  t.controls.press();
  t.controls.use();
  expect(t.moveFloorItem).toHaveBeenCalledTimes(2);
  expect(t.moveFloorItem).toHaveBeenLastCalledWith(gold, pack);
  expect(t.tooLate).not.toHaveBeenCalled();
  t.controls.destroy();
});

it('never takes a different item on release and reports a failed move once', () => {
  const t = live({'101,100': {canPickUp:true, pickupTarget:rope}});
  t.frame(400);
  t.controls.press();
  t.tiles['101,100'] = {canPickUp:true, pickupTarget:gold};
  t.world.tileRevision++;
  t.controls.use();
  expect(t.moveFloorItem).not.toHaveBeenCalled();
  t.frame(500);
  t.moveFloorItem.mockReturnValue(false);
  t.controls.use();
  expect(t.moveFloorItem).toHaveBeenCalledOnce();
  expect(t.tooLate).toHaveBeenCalledOnce();
  t.controls.destroy();
});

it('allows a quick second pickup on another tile', () => {
  const under = {...gold, position:{x:100,y:100,z:7}};
  const t = live({'101,100': {canPickUp:true, pickupTarget:rope}, '100,100': {canPickUp:true, pickupTarget:under}});
  t.frame(400);
  t.controls.use();
  delete t.tiles['101,100'];
  t.world.tileRevision++;
  expect(t.frame(500)).toBe('R3 · Pick up: Gold');
  t.controls.use();
  expect(t.moveFloorItem).toHaveBeenCalledTimes(2);
  expect(t.moveFloorItem).toHaveBeenLastCalledWith(under, {x:0xffff,y:3,z:0});
  t.controls.destroy();
});

it('puts Pick up and Move before creature actions only when the tile has no use', () => {
  const t = live({'101,100': {canPickUp:true, creatureId:42}});
  t.controls.moveWith(vi.fn());
  t.controls.options();
  expect(sheetLabels().slice(0,4)).toEqual(['Pick up','Move','Attack','Follow']);
  expect(document.activeElement?.textContent).toBe('Pick up');
  t.tiles['101,100'] = {canPickUp:true, creatureId:42, use:'open'};
  t.world.tileRevision++;
  t.controls.options();
  expect(sheetLabels().slice(0,5)).toEqual(['Open','Attack','Follow','Pick up','Move']);
  t.controls.destroy();
});

it('offers the top item underfoot and on every surrounding tile in the same R3 menu', () => {
  const tiles: Record<string, Partial<TileActions>> = {};
  for (let x = 99; x <= 101; x++) for (let y = 99; y <= 101; y++) tiles[x + ',' + y] = { canPickUp: true };
  const t = live(tiles);
  for (const [label, x, y] of [['Pick up', 101, 100], ['Pick up underfoot', 100, 100], ['Pick up southwest', 99, 101]] as const) {
    t.controls.options();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')];
    expect(buttons.filter(b => b.textContent?.startsWith('Pick up'))).toHaveLength(9);
    buttons.find(b => b.textContent === label)!.click();
    expect(t.moveFloorItem).toHaveBeenLastCalledWith(expect.objectContaining({ position: { x, y, z: 7 }, stackPos: 2 }), { x: 0xffff, y: 3, z: 0 });
  }
  t.controls.destroy();
});

it('acts with the same decision the prompt names, for every kind of verb', () => {
  const cases: [Partial<TileActions>, string, 'useTile' | 'lookAtTile' | 'attackTarget'][] = [
    [{use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}}, 'R3 · Open', 'useTile'],
    [{use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}}, 'R3 · Climb', 'useTile'],
    [{use:'use', useVerb:'Eat', useTarget:{thingId:9, stackPos:1}}, 'R3 · Eat', 'useTile'],
    [{use:'use', readable:true}, 'R3 · Read', 'lookAtTile'],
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

it('opens the same body when a monster steps on it during the press', () => {
  const t = live({'101,100': {use:'open', useTarget:{thingId:9, stackPos:1}}});
  t.frame(400);
  t.controls.press();
  t.tiles['101,100'] = {creatureId:42, use:'open', useTarget:{thingId:9, stackPos:2}};
  t.world.tileRevision++;
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledOnce();
  expect(t.attackTarget).not.toHaveBeenCalled();
  t.controls.destroy();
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
  expect(t.frame(400)).toBe('R3 · Talk: Sam');
  const talk = vi.fn();
  t.controls.use(talk);
  expect(talk).toHaveBeenCalledWith({id:77, name:'Sam'});
  t.controls.destroy();
  vi.restoreAllMocks();
  const player = live({'101,100': {creatureId:5}});
  expect(player.frame(400)).toBe('');
  expect(player.controls.use(talk)).toBe('Nothing to do here');
  expect(talk).toHaveBeenCalledTimes(1);
  player.controls.destroy();
});

it.each([0, 42])('climbs instead of attacking the faced monster, target %d', target => {
  const t = live({'101,100': {creatureId:42}, '100,100': {use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}}}, target);
  expect(t.frame(400)).toBe('R3 · Climb');
  t.controls.use();
  expect(t.useTile).toHaveBeenCalledWith({x:100,y:100,z:7}, expect.any(Function));
  expect(t.attackTarget).not.toHaveBeenCalled();
  t.controls.destroy();
});

it('offers the other tile’s action on hold: a ladder underfoot keeps the door in front reachable', () => {
  const t = live({'101,100': {use:'use', useVerb:'Open', useTarget:{thingId:8, stackPos:1}},
    '100,100': {use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}}});
  expect(t.frame(400)).toContain('R3 · Climb');
  t.controls.options();
  expect(sheetLabels()).toEqual(expect.arrayContaining(['Climb', 'Look', 'Open ahead']));
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Open ahead')!.click();
  expect(t.useTile).toHaveBeenCalledWith({x:101,y:100,z:7}, expect.any(Function));
  t.controls.destroy();
});

it('climbs from a ladder with a body on it or in front, and lists both on hold', () => {
  const t = live({'100,100': {use:'use', useVerb:'Climb', useTarget:{thingId:9, stackPos:1}, body:{thingId:8, stackPos:2}},
    '101,100': {use:'open', useVerb:'Open', useTarget:{thingId:8, stackPos:1}}}, 0, [], () => {});
  expect(t.frame(400)).toContain('R3 · Climb');
  t.controls.options();
  expect(sheetLabels().slice(0, 2)).toEqual(['Climb', 'Open']);
  expect(sheetLabels()).toContain('Open ahead');
  [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Open')!.click();
  expect(t.openThing).toHaveBeenCalledWith(expect.objectContaining({thingId:8, stackPos:2}), expect.any(Function));
  expect(t.useTile).not.toHaveBeenCalled();
  t.controls.destroy();
  vi.restoreAllMocks();
  const npc = live({...ladderUnder, '101,100': {creatureId:77, use:'open', useVerb:'Open', useTarget:{thingId:8, stackPos:1}}});
  expect(npc.frame(400)).toContain('R3 · Climb');
  npc.controls.destroy();
});

// #713 review fixes.
const ladderUnder = {'100,100': {use:'use' as const, useVerb:'Climb' as const, useTarget:{thingId:9, stackPos:1}}};

it('acts on the decision captured when R3 went down, not one that appeared before release', () => {
  const t = live({'101,100': {use:'use', useVerb:'Open', useTarget:{thingId:8, stackPos:1}}});
  expect(t.frame(400)).toBe('R3 · Open');
  t.controls.press();
  t.tiles['101,100'] = {creatureId:42}; // a monster comes through the door between press and release
  t.world.tileRevision++;
  expect(t.frame(450)).toBe('');
  t.at(460);
  t.controls.use();
  expect(t.attackTarget).not.toHaveBeenCalled();
  expect(t.useTile).not.toHaveBeenCalled();
  t.at(1200);
  t.controls.press();
  t.controls.use();
  expect(t.attackTarget).not.toHaveBeenCalled();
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
  expect(t.tooLate).toHaveBeenCalledOnce();
  t.controls.destroy();
});

it('R3 on the monster already attacked keeps attacking; only hold offers Stop attack', () => {
  const t = live({'101,100': {creatureId:42}}, 42);
  expect(t.frame(400)).toBe('');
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

describe('an NPC close by but not in front (#694)', () => {
  const npcAt = (x: number, y: number, id = 77, name = 'Sam') => ({id, name, x, y, z:7});
  /** Two frames: the prompt follows a new NPC only after it has held for the settle time. */
  const settled = (t: ReturnType<typeof live>, from = 400) => { t.frame(from); return t.frame(from + 450); };

  it('offers Talk within hearing range and talks to that NPC', () => {
    const t = live({}, 0, [npcAt(102, 101)]);
    expect(t.frame(400)).toBe('');
    expect(t.frame(850)).toBe('R3 · Talk: Sam');
    const talk = vi.fn();
    t.controls.use(talk);
    expect(talk).toHaveBeenCalledWith({id:77, name:'Sam'});
    t.controls.destroy();
  });

  it('does not offer Talk for an unclassified creature', () => {
    const t = live({}, 0, [npcAt(102, 101, 79, 'Stranger')]);
    expect(settled(t)).toBe('');
    t.controls.destroy();
  });

  it('asks to move closer at three tiles and never greets from there', () => {
    const t = live({}, 0, [npcAt(103, 100)]);
    expect(settled(t)).toBe('Move closer to talk to Sam');
    const talk = vi.fn();
    expect(t.controls.use(talk)).toBe('Move closer to talk to Sam');
    expect(talk).not.toHaveBeenCalled();
    t.controls.destroy();
  });

  it('shows nothing for an NPC out of range or on another floor', () => {
    const t = live({}, 0, [npcAt(104, 100), {...npcAt(101, 100, 78, 'Upstairs'), z:6}]);
    expect(settled(t)).toBe('');
    expect(t.controls.use(vi.fn())).toBe('Nothing to do here');
    t.controls.destroy();
  });

  it('names the faced NPC when two stand close, then the nearer one', () => {
    const faced = live({}, 0, [npcAt(101, 100, 78, 'Ann'), npcAt(99, 100)]);
    faced.tiles['101,100'] = {creatureId:78};
    expect(settled(faced)).toBe('R3 · Talk: Ann');
    faced.controls.destroy();
    vi.restoreAllMocks();
    const nearer = live({'99,99':{creatureId:77}}, 0, [npcAt(102, 102, 78, 'Ann'), npcAt(99, 99)]);
    expect(settled(nearer)).toBe('R3 · Talk: Sam');
    nearer.controls.destroy();
  });

  it('still offers a nearby NPC with a target, a monster close or recent damage', () => {
    const targeted = live({}, 42, [npcAt(102, 100)]);
    expect(settled(targeted)).toBe('R3 · Talk: Sam');
    targeted.controls.destroy();
    vi.restoreAllMocks();
    const monster = live({}, 0, [npcAt(102, 100), npcAt(100, 102, 42, 'Rat')]);
    expect(settled(monster)).toBe('R3 · Talk: Sam');
    monster.controls.destroy();
    vi.restoreAllMocks();
    const hurt = live({}, 0, [npcAt(102, 100)]);
    hurt.controls.health(100);
    hurt.at(300);
    hurt.controls.health(90);
    expect(settled(hurt)).toBe('R3 · Talk: Sam');
    expect(hurt.frame(6000)).toBe('R3 · Talk: Sam');
    hurt.controls.destroy();
  });

  it('skips an unloaded tile when looking for an NPC', () => {
    const t = live({'101,100': {loaded:false}}, 0, [npcAt(102, 101)]);
    expect(settled(t)).toBe('R3 · Talk: Sam');
    const talk = vi.fn();
    expect(t.controls.use(talk)).toBe('');
    expect(talk).toHaveBeenCalledOnce();
    t.controls.destroy();
    vi.restoreAllMocks();
    const far = live({'101,100': {loaded:false}}, 0, [npcAt(103, 100)]);
    expect(settled(far)).toBe('Move closer to talk to Sam');
    expect(far.controls.use(talk)).toBe('Move closer to talk to Sam');
    far.controls.destroy();
  });

  it('lets a door in front win and offers the NPC on hold', () => {
    const t = live({'101,100': {use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}}}, 0, [npcAt(100, 98)]);
    expect(settled(t)).toBe('R3 · Open');
    const talk = vi.fn();
    t.controls.options(talk);
    const entry = [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')].find(b => b.textContent === 'Talk to Sam');
    entry?.click();
    expect(talk).toHaveBeenCalledWith({id:77, name:'Sam'});
    t.controls.destroy();
  });

  it('does not flicker when the NPC steps out and back in, and never greets one that left', () => {
    const sam = npcAt(102, 100);
    const t = live({}, 0, [sam]);
    expect(settled(t)).toBe('R3 · Talk: Sam');
    sam.x = 103; // three tiles: out of hearing
    t.world.creatureRevision++;
    expect(t.frame(900)).toBe('R3 · Talk: Sam');
    const talk = vi.fn();
    t.at(950);
    t.controls.use(talk);
    expect(talk).not.toHaveBeenCalled();
    sam.x = 102;
    t.world.creatureRevision++;
    expect(t.frame(1100)).toBe('R3 · Talk: Sam');
    sam.x = 103;
    expect(t.frame(1200)).toBe('R3 · Talk: Sam');
    expect(t.frame(1650)).toBe('Move closer to talk to Sam');
    t.controls.destroy();
  });
});

it('names Open on a reachable corpse, and the hold only with a hold binding (#699)', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0,
    getCreature: () => ({direction: 1}), getAllCreatures: () => [], onChange: vi.fn() } as unknown as GameWorld;
  const interactions = { describeTile: () => ({inReach:true, sceneryPrompt:true, use:'open', useVerb:'Open', creatureId:null}),
    useTile: () => true, containersOn: () => [], cancelArmed() {} } as unknown as InteractionsHandle;
  const controls = bindControllerWorld(new Container(), world, interactions, () => false,
    {nextMonster: () => null, attackTarget: vi.fn(), followTarget: vi.fn()} as unknown as CombatBindingHandle, vi.fn(), () => false);
  expect(controls.update(true, withHold, false, 1000)).toBe('R3 · Open\nHold: more');
  expect(controls.update(true, r3, false, 1100)).toBe('R3 · Open');
  controls.destroy();
});

it('opens a depot locker and a corpse, and never offers to empty them (#759, #766)', () => {
  const locker = {use:'open', useVerb:'Open', useTarget:{thingId:9, stackPos:1}, furniture:true} as const;
  const t = live({'101,100': locker}, 0, [], () => {});
  expect(t.controls.update(true, withHold, false, 400)).toBe('R3 · Open\nHold: more');
  t.controls.options();
  expect(sheetLabels()).toContain('Open');
  expect(sheetLabels()).not.toContain('Loot all');
  t.controls.destroy();
  vi.restoreAllMocks();
  const body = live({'101,100': {...locker, furniture:false}}, 0, [], () => {});
  expect(body.controls.update(true, withHold, false, 400)).toBe('R3 · Open\nHold: more');
  body.controls.options();
  expect(sheetLabels()).not.toContain('Loot all');
  body.controls.destroy();
});

it('names the thing or creature a press is about when it is known', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0, playerCreatureId: 1,
    getCreature: (id: number) => id === 42 ? {name: 'Rat'} : {direction: 1}, getAllCreatures: () => [], onChange: vi.fn() } as unknown as GameWorld;
  const line = (tile: Partial<TileActions>) => {
    const controls = bindControllerWorld(new Container(), world, {describeTile: () => ({inReach:true, creatureId:null, ...tile})} as unknown as InteractionsHandle,
      id => id === 42, {nextMonster: () => null} as unknown as CombatBindingHandle, undefined, undefined, undefined, undefined, id => id === 9 ? 'wooden door' : null);
    const text = controls.update(true, r3, false, 1000);
    controls.destroy();
    return text;
  };
  expect(line({creatureId:42})).toBe('');
  expect(line({use:'use', useVerb:'Open', useTarget:{thingId:9, stackPos:1}})).toBe('R3 · Open: wooden door');
  expect(line({use:'use', useVerb:'Open', useTarget:{thingId:8, stackPos:1}})).toBe('R3 · Open');
});
