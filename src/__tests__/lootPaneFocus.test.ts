// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { bindLootPanes } from '../lib/gamepad/lootPanes';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import type { WirePosition } from '../lib/net/common/types';
import { Direction } from '../lib/player';

afterEach(()=> document.body.replaceChildren());

function setup() {
  const manager = new ContainerManager();
  const send = vi.fn();
  const client = { getProtocol:() => new GameProtocol(), send } as unknown as GameClient;
  const notice = vi.fn();
  const pos: WirePosition = {x:11,y:12,z:7};
  const pane = bindLootPanes(client,manager,() => pos,id=>id===111,id=>id===110,notice);
  const open = (id:number) => manager.open({containerId:id,containerItemId:101,name:'Corpse',capacity:6,
    hasParent:false,items:[{id:110,count:3},{id:111}]});
  return {manager,pane,open,send,notice,pos};
}

it('focuses only a matching controller-opened corpse and forgets it on server close', () => {
  const {pane,manager,open,pos} = setup();
  pane.expectWorld(2,pos,false,101);
  open(3); expect(pane.focused).toBe(false);
  open(2); expect(pane.focused).toBe(true);
  manager.close(3); expect(pane.focused).toBe(true);
  manager.close(2); expect(pane.focused).toBe(false);
  pane.destroy();
});

it('stays with a body the server swaps for its next stage, but not with another container', () => {
  const {pane,manager,open,pos,send} = setup();
  pane.expectWorld(2,pos,false,101); open(2);
  pane.move(Direction.East);
  const again = {containerId:2,containerItemId:99,name:'Corpse',capacity:6,hasParent:false,items:[{id:110,count:3},{id:111}]};
  manager.open(again); // 8.60, ten seconds after the kill.
  expect(pane.focused).toBe(true);
  pane.armPrimary(); pane.action('pane:use');
  expect(send).toHaveBeenCalledOnce();
  expect(Array.from(send.mock.calls[0][0].toUint8Array())).toContain(111);
  manager.open({...again,name:'Bag'});
  expect(pane.focused).toBe(false);
  pane.destroy();
});

it('leaves focus and keeps the pane on an attack, with a reversible preference', () => {
  const {pane,open,manager,notice} = setup();
  open(2); pane.focus('container:2'); pane.attacked(false);
  expect(pane.focused).toBe(true);
  pane.attacked(true);
  expect(pane.focused).toBe(false);
  expect(manager.get(2)).toBeDefined();
  expect(notice).toHaveBeenCalledWith(expect.stringContaining('damage'));
  pane.destroy();
});

it('moves the selected stack and ignores a stale item action after a server update', () => {
  const {pane,open,manager,send} = setup();
  open(2); pane.focus('container:2'); pane.armPrimary(); pane.action('pane:options');
  const stale = [...document.querySelectorAll('button')].find(b=>b.textContent==='Use')!;
  manager.removeItem(2,0); stale.click();
  expect(send).not.toHaveBeenCalled();
  pane.move(Direction.West); pane.armPrimary(); pane.action('pane:use');
  expect(send.mock.calls[0][0].toUint8Array()[0]).toBe(0x78);
  pane.destroy();
});

it('walking out of range requests one close and drops focus before the server echoes it', () => {
  const {pane,open,pos,send} = setup();
  pane.expectWorld(1,{...pos},false,101); open(1);
  pos.x++; pane.checkReach(); expect(pane.focused).toBe(true);
  pos.x++; pane.checkReach(); pane.checkReach();
  expect(pane.focused).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
  expect([...send.mock.calls[0][0].toUint8Array()]).toEqual([0x87,1]);
  pane.destroy();
});

it('stops a pending transfer immediately when the server says an item does not fit', () => {
  const {pane,open,notice,send} = setup();
  open(2); pane.focus('container:2'); pane.action('pane:take-all');
  expect(send).toHaveBeenCalledTimes(1);
  pane.refused('You cannot put more objects in this container.');
  expect(notice).toHaveBeenLastCalledWith('Not everything fits.');
  pane.destroy();
});

it('treats a filled vial as one item even when its fluid subtype is greater than one', () => {
  const {pane,manager,open,send} = setup();
  open(2); manager.updateItem(2,0,{id:112,count:7});
  pane.focus('container:2'); pane.armPrimary(); pane.action('pane:options');
  expect([...document.querySelectorAll('button')].map(b=>b.textContent)).not.toContain('Take some…');
  pane.armPrimary(); pane.action('pane:use');
  expect(send.mock.calls[0][0].toUint8Array()[14]).toBe(1);
  pane.action('pane:take-all');
  expect(send.mock.calls[1][0].toUint8Array()[14]).toBe(1);
  pane.destroy();
});

it('damage cancels background Loot all, and a later manual Take all closes the emptied corpse once', () => {
  const {pane,manager,pos,open,send} = setup();
  pane.expectWorld(2,pos,true,101); open(2); expect(pane.focused).toBe(false);
  pane.attacked(true);
  manager.removeItem(2,0);
  pane.focus('container:2'); pane.action('pane:take-all'); manager.removeItem(2,0);
  expect(send.mock.calls.map(([p])=>p.toUint8Array()[0])).toEqual([0x78,0x78,0x87]);
  pane.destroy();
});

it('does not take a replacement that slides under a held button', () => {
  const {pane,manager,open,send} = setup();
  open(2); pane.focus('container:2'); pane.armPrimary();
  manager.removeItem(2,0);
  pane.action('pane:use');
  expect(send).not.toHaveBeenCalled();
  pane.armPrimary(); pane.action('pane:use');
  expect(send).toHaveBeenCalledTimes(1);
  pane.destroy();
});

it('an unrelated window object using a reserved id cannot start background Loot all', () => {
  const {pane,manager,open,pos,send} = setup();
  pane.expectWorld(2,pos,true,102); open(2); // Opened item 101, expected 102.
  expect(send).not.toHaveBeenCalled();
  expect(pane.focused).toBe(false);
  manager.open({containerId:2,containerItemId:102,name:'Intended corpse',capacity:4,hasParent:false,items:[{id:103}]});
  // Once a mismatched window arrived, discard the reservation entirely.
  expect(send).not.toHaveBeenCalled();
  pane.destroy();
});

it('discards a late open reply after leaving the floor', () => {
  const {pane,open,pos,send} = setup();
  pane.expectWorld(2,{...pos},true,101);
  pos.z++;
  open(2);
  expect(send.mock.calls.map(([packet]) => packet.toUint8Array()[0])).toEqual([0x87]);
  pane.destroy();
});

it('ignores a primary release after changing windows and a manual take during bulk transfer', () => {
  const {pane,open,send} = setup();
  open(1); open(2);
  pane.focus('container:1'); pane.armPrimary(); pane.focus('container:2');
  pane.action('pane:use');
  expect(send).not.toHaveBeenCalled();
  pane.action('pane:take-all'); pane.armPrimary(); pane.action('pane:use');
  expect(send).toHaveBeenCalledTimes(1);
  pane.destroy();
});
