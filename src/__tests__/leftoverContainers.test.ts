import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import type { GameClient } from '../lib/net/common/GameClient';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function session() {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher();
  const closed: number[] = [], fromPlayer = new Set<boolean>();
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket, player = true) => { fromPlayer.add(player); const b = new Uint8Array(packet.toArrayBuffer()); if (b[0] === 0x87) closed.push(b[1]); return true; },
  } as unknown as GameClient;
  const binding = bindContainers(client);
  const answer = (id: number) => {
    const out = new OutputPacket(); out.addU8(0x6f); out.addU8(id);
    dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
  };
  const opened = (id: number) => binding.manager.open({containerId:id,containerItemId:1,name:'bag',capacity:8,hasParent:false,items:[]});
  return {binding,manager:binding.manager,closed,fromPlayer,answer,opened};
}

it('closes every window the server may still have open, not all at once and not as the player', () => {
  const t = session();
  t.binding.closeLeftovers();
  expect(t.closed).toEqual([0,1,2,3,4,5,6,7]);
  vi.advanceTimersByTime(1000);
  expect(t.closed).toEqual(Array.from({length:16},(_,id) => id));
  expect(t.fromPlayer.size === 1 && t.fromPlayer.has(false)).toBe(true);
});

it('a server that never answered the tidying up can still close a window', () => {
  const t = session();
  t.binding.closeLeftovers();
  t.opened(0);
  t.answer(0);
  expect(t.manager.list).toEqual([]);
});

it('the late answer does not take the number away from a bag asked for since then', () => {
  const t = session();
  t.binding.closeLeftovers();
  const id = t.manager.nextFreeId(false,true)!;
  t.answer(id);
  expect(t.manager.nextFreeId()).not.toBe(id);
  t.opened(id);
  expect(t.manager.get(id)?.fromWornSlot).toBe(true);
  t.answer(id); // A real close still closes.
  expect(t.manager.get(id)).toBeUndefined();
});

it('leaves windows of this session alone and stops with it', () => {
  const t = session();
  t.binding.closeLeftovers();
  t.opened(9);
  vi.advanceTimersByTime(110);
  expect(t.closed).toEqual([0,1,2,3,4,5,6,7,8]);
  t.binding.destroy();
  vi.advanceTimersByTime(5000);
  expect(t.closed).toEqual([0,1,2,3,4,5,6,7,8]);
});

it('keeps the windows that the server describes at the start, with what the game knew of them', () => {
  const before = session();
  const id = before.manager.nextFreeId(false,true)!;
  before.opened(id);
  const body = before.manager.nextFreeId(false,false,{x:100,y:100,z:7})!;
  before.manager.open({containerId:body,containerItemId:2,name:'body',capacity:8,hasParent:true,items:[]});
  const known = before.manager.whatIsKnown;
  before.binding.destroy();

  const t = session();
  t.binding.closeLeftovers(true,known);
  expect(t.closed).toEqual([15]);
  t.opened(id);
  t.manager.open({containerId:body,containerItemId:2,name:'body',capacity:8,hasParent:true,items:[]});
  vi.advanceTimersByTime(2000);
  expect(t.closed,'only a question until the server answers').toEqual([15]);
  t.manager.open({containerId:5,containerItemId:2,name:'body',capacity:8,hasParent:true,items:[]});
  t.answer(15);
  vi.advanceTimersByTime(2000);
  expect(t.closed.slice(1)).toEqual(Array.from({length:16},(_,n) => n).filter(n => ![id,body,5].includes(n)));
  expect(t.manager.get(id)?.fromWornSlot).toBe(true);
  expect(t.manager.get(body)).toMatchObject({hasParent:false,onFloor:{deep:0,tile:{x:100,y:100,z:7},outermost:2}});
  expect(t.manager.get(5)).toMatchObject({hasParent:true});
  // Known only until then: a new window with that number is another one.
  t.manager.close(id);
  t.opened(id);
  expect(t.manager.get(id)?.fromWornSlot).toBeUndefined();
});

it('a field described again after reconnecting stays visible and cannot receive loot', () => {
  const before = session();
  const field = {containerId:15,containerItemId:1,name:'field',field:true,capacity:30,hasParent:false,items:[{id:2}]};
  before.manager.open(field);
  const known = before.manager.whatIsKnown;
  before.binding.destroy();

  const t = session();
  t.binding.closeLeftovers(true,known);
  t.manager.open(field);
  const window = t.manager.get(15);
  t.manager.open(field,true);
  vi.advanceTimersByTime(2000);
  expect(t.closed).not.toContain(15);
  expect(t.manager.shown[0]).toBe(window);
  expect(window).toMatchObject({name:'On the ground',field:true,fromWornSlot:false});
  expect(t.binding.bags()).toEqual([]);
});

it('the quiver in the background stays there', () => {
  const before = session();
  const id = before.manager.askKept(1)!;
  before.opened(id);
  const known = before.manager.whatIsKnown;
  const t = session();
  t.binding.closeLeftovers(true,known);
  t.opened(id);
  expect(t.manager.kept?.id).toBe(id);
  expect(t.manager.list).toEqual([]);
});
