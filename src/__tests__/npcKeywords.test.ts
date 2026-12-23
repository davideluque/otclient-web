// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildMessageRow } from '../lib/chat/chatDom';
import { ChatManager } from '../lib/chat/ChatManager';
import { asksYesOrNo, npcAnswers, plainNpcText } from '../lib/chat/npcKeywords';
import type { ChatMessage } from '../lib/net/common/types';

const line = (over: Partial<ChatMessage>): ChatMessage =>
  ({ senderName: 'Sam', messageType: 'say', text: 'Say {trade}!', timestamp: Date.now(), position: { x: 1, y: 1, z: 7 }, ...over });

describe('NPC keywords', () => {
  it('reads without the brackets, and leaves loose ones alone', () => {
    expect(plainNpcText('Say {trade} or {bye}.')).toBe('Say trade or bye.');
    expect(plainNpcText('a { b } c {} {')).toBe('a b c {} {');
  });

  it.each([
    ['Do you want to travel to {ice} for {150} gold?', true],
    ['Fine. So you want to buy it?', true],
    ['Where do you want to go?', false],
    ['And what can I do for you?', false],
    ['Which one? Do you like red?', true],
    ['I can help you.', false],
  ])('%s: yes or no is %s', (text, answer) => expect(asksYesOrNo(text)).toBe(answer));

  it('offers each word once, across several lines, without amounts, bye or the word just said', () => {
    expect(npcAnswers(['{Ice} or {ice} for {1,500}?', 'Or {bye}, or {sand}.'], 'sand', false)).toEqual(['Ice', 'yes', 'no']);
    expect(npcAnswers(['Say {yes} or {no}. Do you?'], '', true)).toEqual(['yes', 'no', 'trade']);
  });
});

describe('the chat', () => {
  it('highlights an NPC\'s words and leaves a player\'s brackets as written', () => {
    const npc = buildMessageRow(line({ fromNpc: true }));
    expect(npc.querySelector('.text')?.textContent).toBe('Say trade!');
    expect(npc.querySelector('.npc-word')?.textContent).toBe('trade');
    const player = buildMessageRow(line({}));
    expect(player.querySelector('.text')?.textContent).toBe('Say {trade}!');
    expect(player.querySelector('.npc-word')).toBeNull();
  });

  it('marks system messages, without a name', () => {
    const row = buildMessageRow(line({ senderName: 'Server', system: true, text: 'You see a street lamp.' }));
    expect(row.classList.contains('system')).toBe(true);
    expect(row.querySelector('.sender')).toBeNull();
  });

  it('shows speech over the NPC without the brackets', () => {
    const chat = new ChatManager();
    chat.handleMessage(line({ fromNpc: true }));
    expect(chat.speechBubbles[0].text).toBe('Say trade!');
  });

  it('keeps an open conversation out of the preview but in the history, and only that', () => {
    const chat = new ChatManager();
    chat.setQuietSpeakers(['Sam', 'Me']);
    const said = [line({}), line({ senderName: 'Me', text: 'hi' }), line({ senderName: 'Ann' }),
      line({ senderName: 'Me', messageType: 'privateFrom', position: undefined })];
    said.forEach(msg => chat.handleMessage(msg));
    expect(said.map(msg => msg.inPreview !== false)).toEqual([false, false, true, true]);
    expect(chat.activeChannel?.messages).toHaveLength(4);
    expect(chat.speechBubbles.map(bubble => bubble.senderName)).toEqual(['Ann']);
    chat.setQuietSpeakers(null, Date.now() - 60_000);
    const later = line({ text: 'Next!' });
    chat.handleMessage(later);
    expect(later.inPreview).toBeUndefined();
  });
});
