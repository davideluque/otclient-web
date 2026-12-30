// @vitest-environment happy-dom

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Application } from 'pixi.js';
import { SERVER_LOG_CHANNEL_ID } from '../lib/chat/ChatManager';
import { DatAttr, type ThingType } from '../lib/dat';
import { GameWorld } from '../lib/GameWorld';
import { bindChat } from '../lib/jamera/chatBinding';
import { bindInteractions } from '../lib/jamera/interactions';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import type { MapTile } from '../lib/net/common/types';
import { containerSlotPosition, inventorySlotPosition } from '../lib/net/common/virtualPosition';

const refusal = 'You cannot use this object.';
const east = { x: 101, y: 100, z: 7 }, south = { x: 100, y: 101, z: 7 };
const lever = 2772, bag = 1987, bush = 3699;
function tile(position: typeof east, ...ids: number[]): MapTile {
  const items = ids.map(id => ({ id }));
  return { ...position, items, creatures: [], things: items.map(item => ({ kind: 'item', item })) };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe.each([
  { version: '7.6', Protocol: Protocol76, status: 0x17, description: 0x16 },
  { version: '8.6', Protocol: Protocol86, status: 26, description: 25 },
])('a refused world use on $version', ({ Protocol, status, description }) => {
  function setup(id = lever) {
    vi.useFakeTimers();
    const protocol = new Protocol(), client = new GameClient('', {}, protocol);
    const sent: number[][] = [];
    const send = vi.fn((packet: OutputPacket) => { sent.push([...packet.toUint8Array()]); return true; });
    Object.assign(client, { state: 'in_game', gameConn: { send } });
    const target = tile(east, 100, id), other = tile(south, 100, lever);
    const world = Object.assign(new GameWorld(protocol), {
      playerX: 100, playerY: 100, playerZ: 7,
      getTile: (x: number, y: number, z: number) => z !== 7 ? undefined
        : x === 101 && y === 100 ? target : x === 100 && y === 101 ? other : undefined,
    });
    const dat = new Map([
      [100, { attrs: new Map([[DatAttr.Ground, 150]]) }],
      [lever, { attrs: new Map([[DatAttr.LensHelp, 1103]]) }],
      [bag, { attrs: new Map([[DatAttr.Container, true]]) }],
      [bush, { attrs: new Map([[DatAttr.OnBottom, true], [DatAttr.NotMoveable, true], [DatAttr.NotWalkable, true]]) }],
    ] as never) as Map<number, ThingType>;
    world.setDatIndex(dat);
    const canvas = document.createElement('canvas'), onMenu = vi.fn(() => null);
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    document.body.append(canvas);
    document.elementFromPoint = () => canvas;
    const app = { canvas, screen: { width: 800, height: 600 } } as unknown as Application;
    const handle = bindInteractions(client, world, app, dat, { onMenu });
    const chat = bindChat(client, document.body, { onUseAnswer: refused => handle.useAnswered(refused) });
    onTestFinished(() => { chat.destroy(); handle.destroy(); });
    sent.length = 0;
    function answer(text = refusal, kind = status) {
      const out = new OutputPacket();
      out.addU8(protocol.serverOpcodes.TextMessage);
      out.addU8(kind);
      out.addString(text);
      client.getDispatcher().dispatch(new InputPacket(out.toArrayBuffer()));
    }
    const log = () => chat.manager.getChannel(SERVER_LOG_CHANNEL_ID)?.messages.map(m => m.text);
    const overlay = () => document.querySelector('.game-message-overlay')!.textContent;
    const click = (keys: MouseEventInit = {}) => {
      const at = { clientX: 432, clientY: 300, ...keys, detail: 1, bubbles: true };
      canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse' }));
      canvas.dispatchEvent(new MouseEvent('mouseup', at));
      canvas.dispatchEvent(new MouseEvent('click', at));
    };
    const tap = (duration = 0) => {
      const at = { clientX: 432, clientY: 300, pointerType: 'touch', pointerId: 1 };
      canvas.dispatchEvent(new PointerEvent('pointerdown', at));
      vi.advanceTimersByTime(duration);
      canvas.dispatchEvent(new PointerEvent('pointerup', at));
      canvas.dispatchEvent(new MouseEvent('click', at));
    };
    function visibleRefusal() {
      const before = sent.slice();
      answer();
      expect(sent).toEqual(before);
      expect(overlay()).toContain(refusal);
      expect(log()).toContain(refusal);
    }
    return { client, protocol, send, sent, handle, target, onMenu, answer, log, overlay, click, tap, visibleRefusal };
  }

  it.each(['tap', 'click', 'controller', 'fixed scenery'])('looks once on %s and hides only the matching refusal', by => {
    const id = by === 'fixed scenery' ? bush : lever;
    const { handle, sent, answer, click, tap, log, overlay, visibleRefusal } = setup(id);
    if (by === 'click') click();
    else if (by === 'controller') expect(handle.useTile(east, vi.fn())).toBe(true);
    else tap();
    const target = [101, 0, 100, 0, 7, id & 255, id >> 8, 1];
    expect(sent).toEqual([[0x82, ...target, 0]]);
    vi.advanceTimersByTime(2000);
    answer();
    expect(sent).toEqual([[0x82, ...target, 0], [0x8c, ...target]]);
    expect(overlay()).toBe('');
    expect(log()).toEqual([]);
    answer('You see a lever.', description);
    expect(document.querySelector('.look-text')!.textContent).toBe('You see a lever.');
    expect(log()).toEqual(['You see a lever.']);
    visibleRefusal();
  });

  it('remembers the tile as sent even when the caller reuses its position', () => {
    const { handle, sent, answer } = setup();
    const position = { ...east };
    handle.useTile(position);
    Object.assign(position, south);
    answer();
    expect(sent[1]).toEqual([0x8c, ...sent[0].slice(1, -1)]);
  });

  it('also looks after a manual Ctrl-click on a container in the world', () => {
    const { click, sent, answer } = setup(bag);
    click({ ctrlKey: true });
    answer();
    expect(sent.map(p => p[0])).toEqual([0x82, 0x8c]);
  });

  it('shows the refusal if the use packet never went out', () => {
    const { handle, visibleRefusal, send } = setup();
    send.mockReturnValueOnce(false);
    expect(handle.useTile(east)).toBe(false);
    visibleRefusal();
  });

  it('remembers only the latest use and its stack position, even with another item below it', () => {
    const { handle, sent, answer, target } = setup();
    target.things.push({ kind: 'item', item: { id: 123 } });
    handle.useTile(south);
    handle.useTile(east);
    answer();
    expect(sent.map(p => p[0])).toEqual([0x82, 0x82, 0x8c]);
    expect(sent[2]).toEqual([0x8c, 101, 0, 100, 0, 7, lever & 255, lever >> 8, 1]);
  });

  it.each(['Too far away.', 'It is locked.', 'You do not have permission.', refusal + ' ', refusal.toLowerCase(), refusal.slice(0, -1)])('keeps "%s" and consumes the pending use', text => {
    const { handle, answer, overlay, log, visibleRefusal } = setup();
    handle.useTile(east);
    answer(text);
    expect(overlay()).toBe(text);
    expect(log()).toEqual([text]);
    visibleRefusal();
  });

  it('ignores unrelated descriptions, including the same words outside a refusal', () => {
    const { handle, answer, sent, log } = setup();
    handle.useTile(east);
    answer(refusal, description);
    expect(log()).toEqual([refusal]);
    expect(sent).toHaveLength(1);
    answer();
    expect(sent.map(p => p[0])).toEqual([0x82, 0x8c]);
  });

  it.each(['late', 'removed', 'moved', 'replaced', 'changed id', 'failed look'])('shows the refusal when %s', reason => {
    const { handle, target, send, visibleRefusal } = setup();
    handle.useTile(east);
    if (reason === 'late') vi.advanceTimersByTime(2001);
    if (reason === 'removed') target.things.pop();
    if (reason === 'moved') target.things.unshift({ kind: 'item', item: { id: 100 } });
    if (reason === 'replaced') target.things[1] = { kind: 'item', item: { id: lever } };
    if (reason === 'changed id') target.items[1].id++;
    if (reason === 'failed look') send.mockReturnValueOnce(false);
    visibleRefusal();
  });

  it.each(['look', 'step', 'route', 'attack', 'use with', 'aim', 'hotkey', 'bag', 'equipment', 'automatic loot'])('forgets a use on %s and never looks for that action', action => {
    const { handle, client, protocol, visibleRefusal, sent } = setup(action === 'automatic loot' ? bag : lever);
    expect(handle.useTile(east)).toBe(true);
    const { actions, movement } = protocol;
    switch (action) {
      case 'look': handle.lookAtTile(south); break;
      case 'step': client.send(movement.buildMove(7)); break;
      case 'route': handle.walkRoute([1, 2]); break;
      case 'attack': client.send(actions.buildAttack(42)); break;
      case 'use with': client.send(actions.buildUseItemWith(east, lever, 1, south, lever, 1)); break;
      case 'aim': handle.armUseWith({ position: east, thingId: lever, stackPos: 1 }); break;
      case 'hotkey': client.send(actions.buildUseItem(actions.hotkeySource(lever, 0).position, lever, 0)); break;
      case 'bag': client.send(actions.buildUseItem(containerSlotPosition(1, 2), lever, 2)); break;
      case 'equipment': client.send(actions.buildUseItem(inventorySlotPosition(5), lever, 5)); break;
      case 'automatic loot': handle.openThing(handle.containersOn(east)[0], vi.fn(), 'automatic'); break;
    }
    expect(sent).toHaveLength(action === 'aim' ? 1 : 2);
    visibleRefusal();
  });

  it('still opens the menu on hold and looks directly on Shift-click', () => {
    const { tap, click, onMenu, sent, visibleRefusal } = setup();
    tap(600);
    expect(onMenu).toHaveBeenCalledOnce();
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(600);
    click({ shiftKey: true });
    expect(sent.map(p => p[0])).toEqual([0x8c]);
    visibleRefusal();
  });
});
