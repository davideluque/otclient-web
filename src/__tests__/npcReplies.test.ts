import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { followNpcTalk } from '../lib/chat/npcReplies';
import type { ChatMessage } from '../lib/net/common/types';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function talk() {
  const manager = new ChatManager(), near = new Set(['Tom', 'Ann']), shops = new Set<string>();
  const stop = followNpcTalk(manager, { hears: name => near.has(name), hasOpenedShop: name => shops.has(name) });
  const line = (message: Partial<ChatMessage>) => manager.handleMessage({ senderName: 'Bob', messageType: 'say', text: '', timestamp: Date.now(), ...message });
  return {
    manager, near, shops, stop,
    say: (text: string) => line({ text, own: true, toNpc: true }),
    /** `aloud`: as on 7.6, where everybody hears it. */
    npc: (senderName: string, text: string, aloud = false) => line({ senderName, text, fromNpc: true, toPlayer: !aloud }),
    get words() { return manager.npcContext?.replies?.map(reply => reply.label) ?? null; },
  };
}

it('offers the words an NPC marks, and yes and no after a question', () => {
  const t = talk();
  t.say('hi');
  expect(t.words).toBeNull();
  t.npc('Tom', 'Hello, Bob. I buy {meat} and tell about the {Town}.');
  expect(t.manager.npcContext?.npcName).toBe('Tom');
  expect(t.words).toEqual(['meat', 'Town', 'trade', 'bye']);
  expect(t.manager.npcContext?.replies?.[1].text).toBe('town');
  t.say('meat');
  t.npc('Tom', 'Do you want to sell {meat} for {2} gold?');
  expect(t.words).toEqual(['yes', 'no', 'trade', 'bye']);
});

it('stops offering trade to one who has no shop', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.say('trade'); t.npc('Tom', 'I have nothing to sell.');
  expect(t.words).toEqual(['bye']);
  // Said with words, and the shop opened all the same.
  t.shops.add('Tom');
  t.say('job'); t.npc('Tom', 'I am a baker.');
  expect(t.words).toEqual(['trade', 'bye']);
});

it('takes the buttons away after bye, on walking off and after a silent minute', () => {
  for (const leave of [(t: ReturnType<typeof talk>) => t.say('bye'), (t: ReturnType<typeof talk>) => { t.near.delete('Tom'); vi.advanceTimersByTime(1000); }, () => { vi.advanceTimersByTime(61_000); }]) {
    const t = talk();
    t.say('hi'); t.npc('Tom', 'Hello.');
    vi.advanceTimersByTime(2000);
    expect(t.words).not.toBeNull();
    leave(t);
    expect(t.words).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  }
});

it('does not take what an NPC says aloud to others for an answer', () => {
  const t = talk();
  t.npc('Tom', 'Hello, Carl. Do you want to {trade}?', true);
  expect(t.words).toBeNull();
  t.say('hi'); t.npc('Tom', 'Hello, Bob.', true);
  t.npc('Ann', 'Fresh {bread}!', true);
  expect(t.manager.npcContext?.npcName).toBe('Tom');
  // Then I greet the other one.
  t.say('hi'); t.npc('Ann', 'Hello, Bob.', true);
  expect(t.manager.npcContext?.npcName).toBe('Ann');
});

it('leaves nothing behind', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.stop();
  expect(t.words).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
