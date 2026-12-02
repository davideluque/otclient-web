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
import { createTapTracker } from '../lib/playtest/instruments';
import type { PlaytestData } from '../lib/playtest/recorder';
import type { GameClient } from '../lib/net/common/GameClient';
import type { GameWorld } from '../lib/GameWorld';
import type { OutputPacket } from '../lib/net/common/OutputPacket';

const protocol = new GameProtocol();
let stop: () => void;
beforeEach(() => vi.useFakeTimers());
afterEach(() => { stop(); vi.useRealTimers(); });

function fixture(stepMs = 240, tickMs = 25) {
  return session(stepMs, tickMs, true).sent;
}

function session(stepMs = 240, tickMs = 60_000, autoConfirm = false) {
  const sent: { opcode: number; at: number }[] = [];
  const world = { playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0 } as GameWorld;
  const reports: PlaytestData[] = [];
  const tracker = createTapTracker({ steps: () => world.selfSteps, emit: data => reports.push(data) });
  const client = {
    getState: () => 'in_game',
    getProtocol: () => protocol,
    send(packet: OutputPacket) {
      sent.push({ opcode: packet.toUint8Array()[0], at: performance.now() });
      if (autoConfirm) setTimeout(() => { world.selfSteps++; }, 10);
    },
  } as unknown as GameClient;
  const keyboard = createKeyboard({
    onMissedPress: (dir, startedAt) => { tracker.sample(dir, 'key', startedAt); walker.sampleInput(); },
    onTurn: direction => client.send(protocol.movement.buildTurn(direction)),
    onDirectionChange: cancelled => {
      if (cancelled) { walker.discardInput(); tracker.sample(null, 'key', performance.now()); return; }
      if (keyboard.heldDirection === null) walker.sampleInput();
    },
  });
  const walker = createWalkController({
    client, world, tickMs, stepMs: () => stepMs, getHeldDirection: () => {
      const dir = keyboard.sampleHeldDirection();
      tracker.sample(dir, 'key', performance.now());
      return dir;
    },
    onStepSent: () => tracker.sent(),
    onBlocked: gate => tracker.blocked(gate),
  });
  stop = () => { keyboard.destroy(); walker.destroy(); };
  return { sent, reports, world, poll: walker.sampleInput };
}

function at(ms: number) { vi.advanceTimersByTime(ms - performance.now()); }
function tap(code: string, down: number, up: number) {
  at(down); key('keydown', code);
  at(up); key('keyup', code);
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

it('drops an already-released unsent direction when Chat takes focus', () => {
  const game = session();
  const chat = fullChat();
  try {
    tap('ArrowRight', 0, 5);
    tap('ArrowLeft', 10, 15);
    tap('ArrowUp', 20, 25);
    chat.open();
    chat.el.querySelector<HTMLButtonElement>('.full-chat-input-row button')!.focus();
    game.world.selfSteps = 2;
    at(300); game.poll();
    expect(game.sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveWest]);
  } finally { chat.destroy(); }
});

it('recognizes two physical left taps while the original right key remains down', () => {
  const game = session();
  key('keydown', 'ArrowRight');
  at(5); key('keydown', 'ArrowLeft');
  game.world.selfSteps = 1;
  at(25); key('keyup', 'ArrowLeft');
  at(40); key('keydown', 'ArrowLeft');
  game.world.selfSteps = 2;
  at(95); key('keyup', 'ArrowLeft');
  at(100); key('keyup', 'ArrowRight');
  at(350); game.poll();
  expect(game.sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveWest, ClientOp.MoveWest]);
});

it('keeps confirmations with their sends when Chat cancels another pending key', () => {
  const game = session();
  const chat = fullChat();
  try {
    tap('ArrowRight', 0, 5);
    tap('ArrowLeft', 10, 15);
    at(20); key('keydown', 'ArrowUp');
    at(25); game.poll();
    at(30); chat.open();
    chat.el.querySelector<HTMLButtonElement>('.full-chat-input-row button')!.focus();
    game.world.selfSteps = 2;
    at(250); game.poll(); chat.close();
    at(260); key('keyup', 'ArrowUp');
    tap('ArrowDown', 300, 320);
    game.world.selfSteps = 3;
    at(450); game.poll();
    at(1800); game.poll();
    expect(game.sent.map(p => p.opcode)).toEqual([ClientOp.MoveEast, ClientOp.MoveWest, ClientOp.MoveSouth]);
    expect(Object.fromEntries(game.reports.map(p => [p.dir, [p.sends, p.steps]])))
      .toEqual({ e: [1, 1], w: [1, 1], n: [0, 0], s: [1, 1] });
  } finally { chat.destroy(); }
});
