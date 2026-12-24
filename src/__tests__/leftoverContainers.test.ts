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
