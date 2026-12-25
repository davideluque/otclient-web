// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { mountController } from '../lib/gamepad/runtime';
import { loadRepeatSlots, saveRepeatSlots } from '../lib/gamepad/bindings';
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
    wornIn:id => id===sword ? 6 : null, nameOf:() => null, useVerb:() => null, needsTarget:() => false, armUseWith:vi.fn(), useOnSelf:vi.fn()},
    {isBody:id => id===106, leaveOut:() => {}});
  function tick(time:number) { now = time; frame(time); }
  function button(index:number, down:boolean) { pad.buttons[index] = {pressed:down,value:Number(down)}; }
  button(4,true); tick(0); button(4,false); tick(16);
  const reserve = (id:number) => control.expectContainer(id,106,{position:pos,thingId:106,stackPos:1,item:{id:106}});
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

it('lets a left stick already walking east continue as the server opens the first corpse', () => {
  const {control,open,tick,pad} = fixture();
  pad.axes[0]=1; tick(32);
  expect(control.heldDirection).toBe(Direction.East);
  open(1); tick(48);
  expect(control.heldDirection).toBe(Direction.East);
  pad.axes[0]=0; tick(64);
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

it('sends no repeated move when a closed modal hands D-pad right to the open body before a frame', () => {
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
    // A modal covers the corpse as it opens, so no frame sees it.
    const sheet = showActionSheet({title:'Tile actions',actions:[{label:'Close',onSelect:() => {}}]});
    open(1);
    sheet.close();
    pad.axes[0] = 0; button(15,true); // The D-pad belongs to the body now, but no frame has seen that yet.
    advance(400);
    expect(moves()).toBe(1);
  } finally { walker.destroy(); }
});

it('preserves active targeting and repeating spells when another corpse opens', () => {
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
