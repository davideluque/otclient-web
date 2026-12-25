// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { bindCombat } from '../lib/jamera/combatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import type { GameClient } from '../lib/net/common/GameClient';
import type { ChatMessage } from '../lib/net/common/types';

vi.mock('../lib/spells', async load => {
  const spells = await load<typeof import('../lib/spells')>();
  const long = { words: 'uteta res test', name: 'Avatar', group: 'support' as const, cooldownMs: 7_200_000 };
  return { ...spells, spellByWords: (words: string) => words === long.words ? long : spells.spellByWords(words) };
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

function mount() {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), send = vi.fn(() => true);
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game', send } as unknown as GameClient;
  return { combat: bindCombat(client, new GameWorld(protocol)), send };
}

function echo(text: string): ChatMessage {
  return { senderName: 'Me', text, messageType: 'say', position: { x: 1, y: 1, z: 7 }, timestamp: Date.now() };
}

it('ignores channel chat and private speech while waiting for the local spell echo', () => {
  const { combat } = mount();
  const words = 'uteta res test';
  combat.cast(words);
  combat.said({ ...echo(words), messageType: 'channel', channelId: 3, position: undefined });
  combat.said({ ...echo(words), position: undefined });
  combat.said({ ...echo(words), messageType: 'whisper' });
  vi.advanceTimersByTime(4000);
  expect(combat.cast(words)).toBe(true);
  combat.destroy();
});

it('ignores a local echo once the failed cast can be retried', () => {
  const { combat } = mount();
  const words = 'uteta res test';
  combat.cast(words);
  vi.advanceTimersByTime(4000);
  combat.said(echo(words));
  expect(combat.cast(words)).toBe(true);
  combat.destroy();
});

it('lets a cast that failed be tried again soon, however long the cooldown is', () => {
  const { combat, send } = mount();
  expect(combat.cast('uteta res test')).toBe(true);
  expect(combat.cast('uteta res test')).toBe(false);
  vi.advanceTimersByTime(4100);
  expect(combat.cast('uteta res test')).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  combat.destroy();
});

it('counts the whole cooldown from the cast once the server repeats the words', () => {
  const { combat } = mount();
  combat.cast('uteta res test');
  vi.advanceTimersByTime(200);
  combat.said(echo('hello'));
  combat.said(echo('Uteta res test "Friend"'));
  vi.advanceTimersByTime(4000);
  expect(combat.cast('uteta res test')).toBe(false);
  expect(combat.cooldownUntil('uteta res test') - performance.now()).toBe(7_200_000 - 4200);
  // Words nobody cast with a button start nothing.
  combat.said(echo('exura'));
  expect(combat.cooldownUntil('exura')).toBe(0);
  combat.destroy();
});
