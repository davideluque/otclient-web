// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { bindCombat } from '../lib/jamera/combatBinding';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import type { GameClient } from '../lib/net/common/GameClient';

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
  combat.said('hello');
  combat.said('Uteta res test "Friend"');
  vi.advanceTimersByTime(4000);
  expect(combat.cast('uteta res test')).toBe(false);
  expect(combat.cooldownUntil('uteta res test') - performance.now()).toBe(7_200_000 - 4200);
  // Words nobody cast with a button start nothing.
  combat.said('exura');
  expect(combat.cooldownUntil('exura')).toBe(0);
  combat.destroy();
});
