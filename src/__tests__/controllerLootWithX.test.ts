// @vitest-environment happy-dom
// #770: after a kill the attack button opens the body and then takes everything.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { ContainerManager } from '../lib/containers';
import type { GameWorld, WorldCreature } from '../lib/GameWorld';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';
import { saveBindings, loadBindings } from '../lib/gamepad/bindings';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { InteractionsHandle } from '../lib/jamera/interactions';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import type { WirePosition } from '../lib/net/common/types';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => vi.useFakeTimers({toFake:['setTimeout','setInterval','clearTimeout','clearInterval']}));
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const X = 0, CIRCLE = 1, CREATE = 8, L1 = 4, R3 = 11, RAT = 0x40000001;
const CLOSE = 0x87, MOVE = 0x78;

function setup() {
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance,'now').mockImplementation(() => now);
  const pad = {index:0, id:'DualSense (Vendor: 054c Product: 0ce6)', mapping:'standard', connected:true, axes:[0,0,0,0],
    buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  vi.stubGlobal('navigator',{getGamepads:() => [pad]});
  const words = loadBindings(); words[0] = 'exura'; words[6] = 'exura vita'; saveBindings(words);

  const manager = new ContainerManager();
  const sent: number[] = [];
  const client = {getProtocol:() => new GameProtocol(), send:(packet:OutputPacket) => { sent.push(packet.toUint8Array()[0]); return true; }} as unknown as GameClient;
  const control = controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const combat = {targetId:0, cooldownUntil:() => 0, attackNextMonster: vi.fn(), manaCost:() => 0, cast:vi.fn()};
  control.enter(combat as unknown as CombatBindingHandle);
  const creatures: WorldCreature[] = [];
  const world = {playerX:100, playerY:100, playerZ:7, selfSteps:0, playerCreatureId:1,
    getCreature:() => ({direction:0, name:'Me'}), getAllCreatures:() => creatures, onCreatureDied:null,
    mayLootAt:() => true, canSee:() => true} as unknown as GameWorld;
  const used: WirePosition[] = [], t = {item:106};
  const bodies = new Set<string>();
  const open = (position:WirePosition, opened:(id:number,itemId:number) => void) => { used.push(position); opened(used.length,106); return true; };
  const interactions = {
    describeTile:({x,y}:WirePosition) => ({inReach:true, use:bodies.has(x+','+y) ? 'open' : null, useTarget:{thingId:t.item, stackPos:1}, creatureId:null}),
    openTile:open, useTile:open,
  } as unknown as InteractionsHandle;
  const player = () => ({x:world.playerX,y:world.playerY,z:7});
  control.bindLoot(client,manager,player,id => id === 106,id => id === 114,vi.fn());
  control.bindInventory({client, containers:manager, equipment:new Map(), subscribeEquipment:() => () => {}, player,
    floorItem:() => null, renderThumb:() => null, capacity:() => null, isContainer:id => id === 106, isStackable:id => id === 114,
    wornIn:() => null, nameOf:() => null, useVerb:() => null, needsTarget:() => false, armUseWith:vi.fn()});
  control.bindWorld(new Container(),world,interactions,id => id >= RAT,combat as unknown as CombatBindingHandle,
    (id,position,all,itemId) => control.expectContainer(id,position,all,itemId));

  const tick = (ms = 16) => { now += ms; frame(now); };
  const button = (index:number, down:boolean) => { pad.buttons[index] = {pressed:down,value:Number(down)}; };
  const tap = (index:number) => { button(index,true); tick(); button(index,false); tick(); };
  function kill(x:number, y = 100) {
    bodies.add(x+','+y);
    world.onCreatureDied!({id:RAT,x,y,z:7,health:0} as WorldCreature);
  }
  const reply = (count = 1, id = used.length) => manager.open({containerId:id,containerItemId:106,name:'Dead rat',capacity:8,
    hasParent:false,items:Array.from({length:count},(_,i) => ({id:114,count:i+2}))});
  const hint = () => document.querySelector<HTMLElement>('.controller-hud-loot')!;
  const note = () => document.querySelector<HTMLElement>('.controller-world-action')!.textContent;
  button(L1,true); tick(); button(L1,false); tick();
  return {top:t,control,manager,combat,creatures,world,used,sent,tick,button,tap,kill,reply,hint,note};
}

it('opens the body with one press, takes everything with the next and closes it', () => {
  const t = setup();
  t.kill(101); t.tick(300);
  expect(t.hint().hidden).toBe(false);
  expect(t.hint().textContent).toBe('✕Loot');
  t.tap(X);
  expect(t.used).toEqual([expect.objectContaining({x:101})]);
  t.tap(X); // Before the answer a second Use would close it again.
  expect(t.used).toHaveLength(1);
  t.reply(2); t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tap(X);
  expect(t.sent).toEqual([MOVE]);
  t.manager.removeItem(1,0); vi.advanceTimersByTime(200);
  expect(t.sent).toEqual([MOVE,MOVE]);
  t.manager.removeItem(1,0);
  expect(t.sent).toEqual([MOVE,MOVE,CLOSE]);
  t.manager.close(1); t.tick();
  expect(t.note()).toBe('All items taken.');
  expect(t.combat.cast).not.toHaveBeenCalled();
  t.tap(X); // Nothing left to loot: the button attacks again.
  expect(t.used).toHaveLength(1);
  expect(t.combat.cast).toHaveBeenCalledWith('exura');
});

it('ignores a press just after the kill, and a button held through it opens nothing', () => {
  const t = setup();
  t.button(X,true); t.tick();
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  t.kill(101); t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tick(500);
  expect(t.used).toEqual([]); // Held since before the kill.
  t.button(X,false); t.tick();
  t.kill(101); t.tick();
  t.button(X,true); t.tick(); t.tick(600); t.button(X,false); t.tick();
  expect(t.used).toEqual([]); // Pressed too soon, however long it is held.
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  t.tap(X);
  expect(t.used).toHaveLength(1);
});

it('goes to a living monster first, also while the body is open, and comes back to the open body', () => {
  const t = setup();
  t.kill(101); t.tick(300);
  t.creatures.push({id:RAT+1,x:99,y:100,z:7,health:50} as WorldCreature); t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  t.creatures.pop(); t.tick();
  t.tap(X); t.reply(); t.tick();
  t.creatures.push({id:RAT+1,x:99,y:100,z:7,health:50} as WorldCreature); t.tick();
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledTimes(2);
  expect(t.sent).toEqual([]);
  t.creatures.pop(); t.tick();
  t.tap(X); // The window is still there: take it back instead of using the body again.
  expect(t.used).toHaveLength(1);
  t.tap(X);
  expect(t.sent).toEqual([MOVE]);
});

it('leaves the other spell sets alone', () => {
  const t = setup();
  t.kill(101); t.tick(300);
  t.button(L1,true); t.tick(); t.tap(X); t.button(L1,false); t.tick();
  expect(t.combat.cast).toHaveBeenCalledWith('exura vita');
  expect(t.used).toEqual([]);
  t.button(L1,true); t.tick();
  expect(t.hint().hidden).toBe(true); // It would cast now.
  t.button(L1,false); t.tick();
  expect(t.hint().hidden).toBe(false);
});

it('keeps the body open and says so when something does not fit', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X); t.reply(2); t.tick(); t.tap(X);
  t.control.refuseLoot('You cannot put more objects in this container.'); t.tick();
  expect(t.note()).toBe('Not everything fits.');
  expect(t.sent).toEqual([MOVE]);
  expect(t.manager.get(1)).toBeDefined();
});

it('gives the button back when the server refuses to open the body', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X);
  t.control.refuseLoot('You are not the owner.'); t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  expect(t.used).toHaveLength(1);
});

it.each([['the attack button',X],['R3',R3]] as const)('circle closes a body opened with %s and does not offer it again', (_, opener) => {
  const t = setup();
  t.world.getCreature = () => ({direction:1}) as WorldCreature;
  t.kill(101); t.tick(300);
  t.tap(opener); t.reply(); t.tick();
  t.tap(CIRCLE);
  expect(t.sent).toEqual([CLOSE]);
  t.manager.close(1); t.tick();
  expect(t.hint().hidden).toBe(true);
});

it('fights after a hit from afar took the controls back, and offers the open body again later', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X); t.reply(); t.tick();
  t.creatures.push({id:RAT+1,name:'Archer',x:104,y:100,z:7,health:100} as WorldCreature);
  t.control.hitBy('Archer'); t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  t.tick(3000); t.tap(X); t.tap(X);
  expect(t.used).toHaveLength(1);
  expect(t.sent).toEqual([MOVE]);
});

it('fights after a hit with an item of the body in hand, too (#832)', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X); t.reply(); t.tick();
  t.tap(3); // Everything the item can do.
  [...document.querySelectorAll<HTMLElement>('.action-sheet button')].find(b => b.textContent === 'Move')!.click();
  t.tick();
  expect(document.querySelector('.inventory-screen .gp-hints')?.textContent).toContain('Cancel');
  t.creatures.push({id:RAT+1,name:'Archer',x:104,y:100,z:7,health:100} as WorldCreature);
  t.control.hitBy('Archer'); t.tick();
  expect(document.querySelector('.inventory-screen')).toBeNull();
  expect(document.querySelector('.pad-loot-help')).toBeNull();
  t.tap(X);
  expect(t.combat.cast).toHaveBeenCalledTimes(1);
  t.tick(3000); t.tap(X); t.tap(X);
  expect(t.sent).toEqual([MOVE]);
});

it('does not open a bag that lies where the body was', () => {
  const t = setup();
  t.kill(101); t.tick(300);
  t.top.item = 200; t.tick();
  expect(t.hint().hidden).toBe(true);
  t.tap(X);
  expect(t.used).toEqual([]);
});

it('opens a second body that falls on one already open', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X); t.reply(); t.tick();
  t.creatures.push({id:RAT+1,x:101,y:100,z:7,health:50} as WorldCreature); t.tick();
  t.creatures.pop(); t.kill(101); t.tick(300);
  t.tap(X);
  expect(t.used).toHaveLength(2);
});

it('still waits for the body when a walk is refused', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X);
  t.control.refuseLoot('There is no way.'); t.tick();
  t.reply(); t.tick(); t.tap(X);
  expect(t.sent).toEqual([MOVE]);
});

it('circle leaves the own backpack open', () => {
  const t = setup();
  t.reply(1,5); t.control.focusPane(); t.tick();
  t.tap(CIRCLE);
  t.tap(CREATE);
  expect(t.sent).toEqual([]);
  expect(t.manager.get(5)).toBeDefined();
});

it('walking away closes the body', () => {
  const t = setup();
  t.kill(101); t.tick(300); t.tap(X); t.reply(); t.tick();
  t.world.playerX = 98; t.tick();
  expect(t.sent).toEqual([CLOSE]);
});

describe('circle while playing with a bag open (#832)', () => {
  function bagOpen() {
    const t = setup();
    t.reply(1, 5); t.tick();
    const spells = () => t.combat.cast.mock.calls.length;
    const hold = (ms: number) => { t.button(CIRCLE,true); t.tick(); for (let spent = 0; spent < ms; spent += 20) t.tick(20); t.button(CIRCLE,false); t.tick(); };
    const offered = () => !!document.querySelector('.pad-loot-close.on');
    return {...t,spells,hold,offered};
  }
  // The window list of the page, so the hint has a window to stand on.
  beforeEach(() => { document.body.innerHTML = '<div class="container-pane"><div data-container-id="5"></div></div>'; });

  it('a tap is the hotkey, a hold closes the bag and says so on it', () => {
    const t = bagOpen();
    expect(t.offered()).toBe(true);
    t.hold(60);
    expect([t.spells(),t.sent]).toEqual([1,[]]);
    t.hold(560);
    expect([t.spells(),t.sent]).toEqual([1,[CLOSE]]);
    expect(t.offered()).toBe(false);
    t.tap(CIRCLE); t.button(CIRCLE,true); t.tick(); // On its way out already: the hotkey is back on the press.
    expect(t.spells()).toBe(3);
  });

  it('is the hotkey at once with health missing, a target or a monster close', () => {
    for (const trouble of ['health','target','monster'] as const) {
      const t = bagOpen();
      if (trouble === 'health') t.control.health(99,100);
      else if (trouble === 'target') t.combat.targetId = RAT;
      else t.creatures.push({id:RAT,name:'Rat',x:101,y:100,z:7,health:100} as WorldCreature);
      t.tick(); t.tick();
      expect(t.offered()).toBe(false);
      t.button(CIRCLE,true); t.tick();
      expect(t.spells()).toBe(1);
      for (let i = 0; i < 40; i++) t.tick(20);
      t.button(CIRCLE,false); t.tick();
      expect([t.spells(),t.sent]).toEqual([1,[]]);
      controller!.destroy();
    }
  });

  it('the hint moves to the next window while the last one is still closing', () => {
    document.body.innerHTML = '<div class="container-pane"><div data-container-id="2"></div><div data-container-id="5"></div></div>';
    const t = bagOpen();
    t.reply(1, 2); t.tick();
    const on = () => document.querySelector('.pad-loot-close')?.closest<HTMLElement>('[data-container-id]')?.dataset.containerId;
    expect(on()).toBe('5');
    t.manager.markClosing(5); t.tick();
    expect(on()).toBe('2');
  });

  it('a bag that goes away or turns into another one while the ring fills ends the hold, without a spell', () => {
    for (const change of ['gone','replaced'] as const) {
      const t = bagOpen();
      t.button(CIRCLE,true); t.tick(); for (let i = 0; i < 15; i++) t.tick(20);
      if (change === 'gone') t.manager.close(5); else t.reply(2, 5);
      for (let i = 0; i < 40; i++) t.tick(20);
      t.button(CIRCLE,false); t.tick();
      expect([change,t.spells(),t.sent]).toEqual([change,0,[]]);
      controller!.destroy();
    }
  });

  it('does not offer to close while another set or a new Skills pane has circle', () => {
    const t = bagOpen();
    t.button(L1,true); t.tick();
    expect(t.offered()).toBe(false);
    t.button(L1,false); t.tick();
    expect(t.offered()).toBe(true);
    const close = vi.fn();
    t.control.paneToggled(close); t.tick();
    expect(t.offered()).toBe(false);
    t.tap(CIRCLE);
    expect([close.mock.calls.length,t.spells(),t.sent]).toEqual([1,0,[]]);
  });

  it('heals at once when damage comes in the middle of a hold', () => {
    const t = bagOpen();
    t.control.health(100,100);
    t.button(CIRCLE,true); t.tick(); t.tick(300);
    expect(t.spells()).toBe(0);
    t.control.health(60,100); t.tick();
    expect(t.spells()).toBe(1);
    for (let i = 0; i < 40; i++) t.tick(20);
    expect([t.spells(),t.sent]).toEqual([1,[]]);
  });
});
