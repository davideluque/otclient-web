// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { mountController } from '../lib/gamepad/runtime';
import { loadBindings, loadRepeatSlots, saveBindings, saveRepeatSlots } from '../lib/gamepad/bindings';
import { showActionSheet } from '../lib/actionSheet';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { Direction } from '../lib/player';
import { createWalkController } from '../lib/jamera/walkController';
import { ClientOp } from '../lib/net/7.6/opcodes';
import type { GameWorld } from '../lib/GameWorld';
import { saveHoldMs } from '../lib/holdTime';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => vi.useFakeTimers({toFake:['setTimeout','setInterval','clearTimeout','clearInterval']}));
afterEach(() => {
  vi.useRealTimers();
  controller?.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture() {
  let frame: FrameRequestCallback;
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance,'now').mockImplementation(() => now);
  vi.spyOn(HTMLElement.prototype,'getClientRects').mockImplementation(function(this:HTMLElement) {
    return (this.isConnected ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList;
  });
  const pad = {index:0, id:'Test', mapping:'standard', connected:true, axes:[0,0,0,0],
    buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  vi.stubGlobal('navigator',{getGamepads:() => [pad]});
  const manager = new ContainerManager();
  const pos = {x:100,y:100,z:7};
  const sent: Uint8Array[] = [];
  const client = {getProtocol:() => new GameProtocol(), send:(packet:OutputPacket) => sent.push(packet.toUint8Array())} as unknown as GameClient;
  const control = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller = control;
  const combat = {cooldownUntil:() => 0, manaCost:() => 0, cast:vi.fn(), attackNextMonster:vi.fn()};
  control.enter(combat as unknown as CombatBindingHandle);
  const sword = 115;
  control.bindInventory({client, containers:manager, equipment:new Map(), subscribeEquipment:() => () => {}, player:() => pos,
    floorItem:() => null, renderThumb:() => null, capacity:() => null, isContainer:id => id===106, isStackable:id => id===114,
    wornIn:id => id===sword ? 6 : null, nameOf:() => null, useVerb:() => null, needsTarget:() => false, armUseWith:vi.fn()});
  control.bindLoot(client,manager,() => pos, id => id===106, id => id===114, vi.fn());
  function tick(time:number) { now = time; frame(time); }
  function button(index:number, down:boolean) { pad.buttons[index] = {pressed:down,value:Number(down)}; }
  button(4,true); tick(0); button(4,false); tick(16);
  const reserve = (id:number) => control.expectContainer(id,pos,false,106);
  function receive(id:number, counts = [5]) {
    manager.open({containerId:id,containerItemId:106,name:'Training corpse',capacity:8,
      hasParent:false,items:counts.map(count => ({id:114,count}))});
  }
  function open(id:number, counts?: number[]) { reserve(id); receive(id,counts); }
  function take(time:number) {
    button(2,true); tick(time); button(2,false); tick(time+1);
  }
  return {control,combat,open,reserve,receive,tick,button,pad,sent,take};
}

function stackMove(windowId:number, slot:number, count:number) {
  return Uint8Array.of(0x78,
    0xff, 0xff, 0x40 + windowId, 0, slot, // source container and slot
    114, 0, slot,                        // item and source stack position
    0xff, 0xff, 3, 0, 0,                 // backpack equipment slot
    count);
}

it('accepts a new Cross hold after Tile actions closes and its Open reply arrives before another poll', async () => {
  const {control,reserve,receive,tick,button} = fixture();
  const sheet = showActionSheet({title:'Tile actions',actions:[{label:'Open',onSelect:() => reserve(1)}]});
  await vi.waitFor(() => expect(control.blocksMovement).toBe(true));
  tick(32);
  sheet.el.querySelector('button')!.click();
  receive(1);
  await vi.waitFor(() => expect(control.blocksMovement).toBe(false));
  button(0,true); tick(50); tick(600);
  expect(document.querySelector('.inventory-screen .gp-hints')?.textContent ?? '').toContain('Cancel'); // In hand.
});

it('lets a left stick already walking east continue as the server opens the first corpse', () => {
  const {control,open,tick,pad} = fixture();
  pad.axes[0]=1; tick(32);
  expect(control.heldDirection).toBe(Direction.East);
  open(1); tick(48);
  expect(control.heldDirection).toBe(Direction.East);
  pad.axes[0]=0; tick(64);
  expect(control.heldDirection).toBeNull();
});

it('rechecks the walking stick between pane frames without consuming spell presses or D-pad navigation', () => {
  const {control,combat,open,tick,button,pad} = fixture();
  open(1); tick(32);
  pad.axes[0] = 1; tick(48);
  button(5,true); // R1 still belongs to the spell bar in a pane.
  expect(control.stillHolding(Direction.East)).toBe(true);
  pad.axes[0] = 0; button(15,true); // The pane owns D-pad right.
  expect(control.stillHolding(Direction.East)).toBe(false);
  expect(control.stillHolding(Direction.East)).toBe(false);
  expect(combat.cast).not.toHaveBeenCalled();
  tick(64);
  expect(combat.cast).toHaveBeenCalledTimes(1);
  expect(control.heldDirection).toBeNull();
});

it('rechecks the walking stick with the chosen hold time', () => {
  saveHoldMs(1000);
  try {
    const {control,tick,button,pad} = fixture();
    pad.axes[0] = 1; tick(32);
    button(17,true); tick(48); // The touchpad: held for a second it opens the map.
    vi.spyOn(performance,'now').mockReturnValue(700);
    expect(control.stillHolding(Direction.East)).toBe(true);
    vi.spyOn(performance,'now').mockReturnValue(1100);
    expect(control.stillHolding(Direction.East)).toBe(false);
  } finally { localStorage.clear(); }
});

it('lights the spell buttons that still cast beside an open corpse, not the four the corpse uses', () => {
  const {open,tick,button} = fixture();
  open(1); tick(32);
  for (const index of [0,2,3,5]) button(index,true);
  tick(48);
  const pressed = [...document.querySelectorAll<HTMLElement>('.controller-hud ul.on li')]
    .filter(li => li.dataset.pressed === 'true').map(li => li.dataset.key);
  expect(pressed).toEqual(['r1']);
});

it('sends no repeated move when a closed modal hands D-pad right to the corpse pane before a frame', () => {
  const {control,open,tick,button,pad,sent} = fixture();
  const world = {playerX:100,playerY:100,playerZ:7,selfSteps:0} as GameWorld;
  const walker = createWalkController({client:{getState:() => 'in_game',getProtocol:() => new GameProtocol(),
    send:(packet:OutputPacket) => sent.push(packet.toUint8Array())} as unknown as GameClient, world,
    getHeldDirection:() => control.heldDirection, canRepeat:dir => control.stillHolding(dir)});
  let clock = 32;
  vi.spyOn(performance,'now').mockImplementation(() => clock);
  const advance = (ms:number) => { for (let spent = 0; spent < ms; spent += 25) { clock += 25; vi.advanceTimersByTime(25); } };
  const moves = () => sent.filter(packet => packet[0] === ClientOp.MoveEast).length;
  try {
    pad.axes[0] = 1; tick(32);
    advance(50);
    expect(moves()).toBe(1);
    world.selfSteps++;
    // A modal covers the corpse as it opens, so no frame caches the pane.
    const sheet = showActionSheet({title:'Tile actions',actions:[{label:'Close',onSelect:() => {}}]});
    open(1);
    sheet.close();
    pad.axes[0] = 0; button(15,true); // The pane is active now, but the cached frame mode is still gameplay.
    advance(400);
    expect(moves()).toBe(1);
  } finally { walker.destroy(); }
});

it('consumes Cross already down when focus transfers to another corpse, without stopping a held walk', () => {
  const {control,open,tick,button,pad,sent} = fixture();
  open(1); tick(32);
  pad.axes[0]=1; tick(48);
  expect(control.heldDirection).toBe(Direction.East);
  button(0,true); open(2); tick(64); button(0,false); tick(80);
  expect(sent).toHaveLength(0);
  expect(control.heldDirection).toBe(Direction.East);
});

it('accepts a new tap on the next corpse if Cross was physically released when that corpse opened', () => {
  const {open,tick,button,sent} = fixture();
  open(1); tick(32); button(0,true); tick(48);
  button(0,false); open(2);
  button(0,true); tick(64); button(0,false); tick(80);
  expect(sent.map(packet => [packet[0],packet[3]])).toEqual([[ClientOp.UseItem,0x42]]); // Used where it lies.
});

it('consumes Square already down when focus transfers to another corpse, but not a spell of another set', () => {
  const previous = loadBindings(), words = [...previous];
  words[14] = 'exura'; // L2 and Square.
  saveBindings(words);
  const {open,tick,button,combat,sent} = fixture();
  saveBindings(previous);
  open(1); tick(32);
  button(2,true); open(2); tick(48); button(2,false); tick(64);
  expect(sent).toHaveLength(0);
  button(6,true); tick(80); button(2,true); open(3); tick(96);
  expect(combat.cast).toHaveBeenCalledTimes(1);
  expect(sent).toHaveLength(0);
});

it.each([false,true])('consumes Create pressed before the pane transfer, with L1 initially %s', l1Down => {
  const {open,tick,button,sent} = fixture();
  open(1); tick(32);
  button(4,l1Down); button(8,true); open(2); tick(48);
  button(4,!l1Down); tick(64); // Changing layer never rearms a carried Create.
  button(8,false); tick(80);
  expect(sent).toHaveLength(0);
  expect(document.querySelector('[data-pad-dialog]')?.getAttribute('aria-label')).toBeUndefined();
});

it.each([false,true])('accepts fresh Create after release at the pane transfer, with L1 %s', l1Down => {
  const {control,open,tick,button,pad,sent} = fixture();
  open(1,[]); tick(32);
  pad.axes[0] = 1; tick(40);
  button(8,true); tick(48); // Take all on an empty corpse closes it immediately.
  expect(sent.splice(0)).toEqual([Uint8Array.of(0x87,1)]);
  button(8,false); open(2);
  button(4,l1Down); button(8,true);
  expect(control.stillHolding(Direction.East)).toBe(!l1Down); // L1 + Create opens an overlay.
  tick(64);
  expect(sent).toEqual(l1Down ? [] : [stackMove(2,0,5)]);
  expect(!!document.querySelector('[aria-label="Controller layout"]')).toBe(l1Down);
});

it.each([false,true])('keeps D-pad selection on the new corpse until neutral, previously polled %s', sampled => {
  const {open,tick,button,sent,take} = fixture();
  open(1,[5,6,7,8]); tick(32);
  button(15,true);
  if (sampled) tick(48); // The original pane owns the rightward repeat.
  open(2,[5,6,7,8,9,10,11,12]); tick(64); tick(450);
  button(13,true); button(15,false); button(4,true); tick(620); // Roll right to down.
  button(13,false); button(4,false); tick(636); take(652);
  expect(sent).toEqual([stackMove(2,0,5)]);
});

it('starts D-pad navigation and repeat afresh when neutral at transfer follows a right press', () => {
  const {open,tick,button,sent,take} = fixture();
  open(1,[5,6,7,8]); tick(32);
  button(15,true); tick(48);
  button(15,false); open(2,[5,6,7,8]); button(15,true); tick(64);
  take(80); take(410); // The new press moves once, then waits 380 ms.
  tick(444); take(460);
  tick(594); take(610); // Its subsequent repeat is 150 ms.
  expect(sent).toEqual([stackMove(2,1,6),stackMove(2,1,6),stackMove(2,2,7),stackMove(2,3,8)]);
});

it('preserves active targeting and repeating spells when a different corpse receives focus', () => {
  const previous = loadRepeatSlots();
  const repeats = [...previous];
  repeats[4] = true;
  saveRepeatSlots(repeats);
  const {open,tick,button,combat} = fixture();
  saveRepeatSlots(previous);
  open(1); tick(32);
  button(5,true); button(10,true); tick(48);
  expect(combat.cast.mock.calls).toEqual([['utamo vita']]);
  open(2); button(10,false); tick(80);
  expect(combat.attackNextMonster).toHaveBeenCalledTimes(1);
  tick(168);
  expect(combat.cast.mock.calls).toEqual([['utamo vita'],['utamo vita']]);
});
