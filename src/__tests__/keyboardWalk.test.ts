/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKeyboard } from '../lib/keyboard';
import { createWalkController } from '../lib/jamera/walkController';
import { createFullChatView } from '../lib/chat/FullChatView';
import { ChatManager } from '../lib/chat/ChatManager';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { ClientOp } from '../lib/net/7.6/opcodes';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import type { OutputPacket } from '../lib/net/common/OutputPacket';

const protocol = new GameProtocol();
let stop: () => void;
beforeEach(() => vi.useFakeTimers());
afterEach(() => { stop(); vi.useRealTimers(); });

function fixture(stepMs = 240, tickMs = 25) {
  const sent: { opcode: number; at: number }[] = [];
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const client = {
    getState: () => 'in_game',
    getProtocol: () => protocol,
    send(packet: OutputPacket) {
      sent.push({ opcode: packet.toUint8Array()[0], at: performance.now() });
      setTimeout(() => { world.selfSteps++; }, 10);
    },
  } as unknown as GameClient;
  const keyboard = createKeyboard({
    onMissedPress: () => walker.sampleInput(),
    onTurn: direction => client.send(protocol.movement.buildTurn(direction)),
    onDirectionChange: cancelled => {
      if (cancelled) { walker.discardInput(); return; }
      if (keyboard.heldDirection === null) walker.sampleInput();
    },
  });
  const walker = createWalkController({
    client, world, tickMs, stepMs: () => stepMs, getHeldDirection: () => keyboard.sampleHeldDirection(),
  });
  stop = () => { keyboard.destroy(); walker.destroy(); };
  return sent;
}

function key(type: 'keydown' | 'keyup', code: string, target: EventTarget = window) {
  target.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
}

it.each([150, 240])('sends one step for a 160 ms keyboard tap on %i ms ground', stepMs => {
  const sent = fixture(stepMs);
  vi.advanceTimersByTime(1);
  key('keydown', 'ArrowRight');
  vi.advanceTimersByTime(160);
  key('keyup', 'ArrowRight');
  vi.advanceTimersByTime(800);
  expect(sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast]);
});

function fullChat() {
  const chat = createFullChatView(new ChatManager(), protocol, () => {}, document.body, {});
  // jsdom does not lay out the native chat view. Mirror its display:none/open rule.
  vi.spyOn(chat.el, 'getClientRects').mockImplementation(() =>
    (chat.el.classList.contains('open') ? [new DOMRect(0, 0, 800, 600)] : []) as unknown as DOMRectList);
  return chat;
}

it('keeps walking and Ctrl-arrow turns out of open Chat, including its focused Send button', () => {
  const sent = fixture(240, 250);
  const chat = fullChat();
  try {
    chat.open();
    const send = chat.el.querySelector<HTMLButtonElement>('.full-chat-input-row button')!;
    send.focus();
    key('keydown', 'ArrowRight', send);
    vi.advanceTimersByTime(100);
    key('keyup', 'ArrowRight', send);
    send.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', ctrlKey: true, bubbles: true }));
    key('keydown', 'ArrowLeft', document.body);
    chat.close();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', repeat: true }));
    vi.advanceTimersByTime(500);
    key('keyup', 'ArrowLeft');
    expect(sent).toEqual([]);
    key('keydown', 'ArrowRight');
    vi.advanceTimersByTime(100);
    key('keyup', 'ArrowRight');
    expect(sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast]);
  } finally { chat.destroy(); }
});

it('discards an unsampled world press when Chat takes focus before keyup', () => {
  const sent = fixture(240, 250);
  const chat = fullChat();
  try {
    key('keydown', 'ArrowRight');
    vi.advanceTimersByTime(10);
    chat.open();
    chat.el.querySelector<HTMLButtonElement>('.full-chat-input-row button')!.focus();
    chat.close();
    key('keyup', 'ArrowRight');
    vi.advanceTimersByTime(500);
    expect(sent).toEqual([]);
  } finally { chat.destroy(); }
});

it('keeps the normal first-send and repeat times for a sustained keyboard hold', () => {
  const sent = fixture();
  vi.advanceTimersByTime(1);
  key('keydown', 'ArrowRight');
  vi.advanceTimersByTime(198);
  key('keyup', 'ArrowRight');
  vi.advanceTimersByTime(800);
  expect(sent).toEqual([
    { opcode: ClientOp.MoveEast, at: 25 },
    { opcode: ClientOp.MoveEast, at: 175 },
  ]);
});

it('does not owe a third step when an older key is briefly uncovered before the next poll', () => {
  const sent = fixture();
  vi.advanceTimersByTime(1);
  key('keydown', 'ArrowRight');
  vi.advanceTimersByTime(4);
  key('keydown', 'ArrowLeft');
  vi.advanceTimersByTime(4);
  key('keyup', 'ArrowLeft');
  vi.advanceTimersByTime(3);
  key('keyup', 'ArrowRight');
  vi.advanceTimersByTime(1000);
  expect(sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveWest]);
});

it('resumes the older direction when it is still held on later polls', () => {
  const sent = fixture();
  key('keydown', 'ArrowRight');
  vi.advanceTimersByTime(30);
  key('keydown', 'ArrowLeft');
  vi.advanceTimersByTime(40);
  key('keyup', 'ArrowLeft');
  vi.advanceTimersByTime(600);
  key('keyup', 'ArrowRight');
  expect(sent.slice(0, 3).map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveWest, ClientOp.MoveEast]);
  expect(sent.slice(3).every(p => p.opcode === ClientOp.MoveEast)).toBe(true);
});

it('counts two separate short presses of the same key before a delayed poll', () => {
  const sent = fixture(240, 250);
  for (let i = 0; i < 2; i++) {
    key('keydown', 'ArrowRight');
    vi.advanceTimersByTime(100);
    key('keyup', 'ArrowRight');
  }
  vi.advanceTimersByTime(1000);
  expect(sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveEast]);
});
