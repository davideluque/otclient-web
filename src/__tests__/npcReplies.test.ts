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
  vi.advanceTimersByTime(2000);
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
  // Then I greet the other one, who takes a moment.
  t.say('hi'); vi.advanceTimersByTime(2500); t.npc('Ann', 'Hello, Bob.', true);
  expect(t.manager.npcContext?.npcName).toBe('Ann');
});

it('keeps offering trade when the shop opens after the answer', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.say('trade'); t.npc('Tom', 'Of course, just browse through my wares.');
  t.shops.add('Tom');
  vi.advanceTimersByTime(3000);
  expect(t.words).toEqual(['trade', 'bye']);
});

it('brings it back when the shop was slow', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.say('trade'); t.npc('Tom', 'Of course.');
  vi.advanceTimersByTime(2000);
  t.shops.add('Tom');
  vi.advanceTimersByTime(1000);
  expect(t.words).toEqual(['trade', 'bye']);
});

it('is over after bye, whatever the NPC says to it, until the player speaks again', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.say('bye'); t.npc('Tom', 'Good bye, Bob.');
  expect(t.words).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  t.say('hi'); t.npc('Tom', 'Hello again.');
  expect(t.words).not.toBeNull();
});

it('takes no talk between players near an NPC for a greeting, and is not kept going by what the NPC calls out', () => {
  const t = talk();
  t.say('did you see that dragon?'); t.npc('Tom', 'Fresh {bread}!', true);
  expect(t.words).toBeNull();
  t.say('hi'); t.npc('Tom', 'Hello, Bob.', true);
  for (let i = 0; i < 13; i++) { vi.advanceTimersByTime(5000); t.npc('Tom', 'Fresh {bread}!', true); }
  expect(t.words).toBeNull();
});

it('finds the NPC that answers the greeting behind one that calls out', () => {
  const t = talk();
  t.say('hi'); t.npc('Ann', 'Fresh {bread}!', true); t.npc('Tom', 'Hello, Bob.', true);
  expect(t.manager.npcContext?.npcName).toBe('Tom');
  t.npc('Ann', 'Bob, my {bread} is fresh!', true);
  expect(t.manager.npcContext?.npcName).toBe('Tom');
});

it('keeps the last words until the NPC answers, however long it takes', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello. I tell about the {town} and the {king}.');
  const before = t.words;
  t.say('town');
  vi.advanceTimersByTime(5000);
  expect(t.words).toEqual(before);
  t.npc('Tom', 'It is old.');
  expect(t.words).toEqual(['trade', 'bye']);
});

it('leaves nothing behind', () => {
  const t = talk();
  t.say('hi'); t.npc('Tom', 'Hello.');
  t.stop();
  expect(t.words).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
