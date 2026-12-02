// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { mountController } from '../lib/gamepad/runtime';
import { showActionSheet } from '../lib/actionSheet';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { Direction } from '../lib/player';

let controller: ReturnType<typeof mountController> | undefined;
afterEach(() => {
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
  control.enter({cooldownUntil:() => 0} as unknown as CombatBindingHandle);
  control.bindLoot(client,manager,() => pos, id => id===106, id => id===114, vi.fn());
  function tick(time:number) { now = time; frame(time); }
  function button(index:number, down:boolean) { pad.buttons[index] = {pressed:down,value:Number(down)}; }
  button(4,true); tick(0); button(4,false); tick(16);
  const reserve = (id:number) => control.expectContainer(id,pos,false,106);
  function receive(id:number) {
    manager.open({containerId:id,containerItemId:106,name:'Training corpse',capacity:8,
      hasParent:false,items:[{id:114,count:5}]});
  }
  function open(id:number) { reserve(id); receive(id); }
  return {control,open,reserve,receive,tick,button,pad,sent};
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
  expect(document.querySelector('.action-sheet')?.textContent ?? '').toContain('Take some');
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
  expect(sent.map(packet => Array.from(packet))).toEqual([[
    0x78,
    0xff, 0xff, 0x42, 0x00, 0x00, // container 2, slot 0
    114, 0, 0,                     // item and source stack position
    0xff, 0xff, 0x03, 0x00, 0x00, // backpack equipment slot
    5,
  ]]);
});
