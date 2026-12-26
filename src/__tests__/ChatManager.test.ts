import { describe, it, expect, beforeEach } from 'vitest';
import { ChatManager, DEFAULT_CHANNEL_ID, type SpeechBubble } from '../lib/chat/ChatManager';
import { composeSpeech } from '../lib/chat/SpeechBubbleRenderer';
import type { ChatMessage, SpeakKind } from '../lib/net/common/types';
import { ChannelId, PUBLIC_CHANNELS } from '../lib/net/7.6/chatProtocol';

function makeMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    senderName: 'Player',
    messageType: 'say',
    text: 'Hello',
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('ChatManager', () => {
  let chat: ChatManager;

  beforeEach(() => {
    chat = new ChatManager(PUBLIC_CHANNELS);
  });

  it('starts with default channels', () => {
    const channels = chat.channelList;
    expect(channels.length).toBeGreaterThanOrEqual(4);
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)).toBeDefined();
    expect(chat.getChannel(ChannelId.Trade)).toBeDefined();
  });

  it('starts with Default as active channel', () => {
    expect(chat.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
  });

  it('routes Say messages to Default channel', () => {
    chat.handleMessage(makeMsg({ messageType: 'say', position: { x: 0, y: 0, z: 7 } }));
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)!.messages).toHaveLength(1);
  });

  it('routes Channel messages to the specified channel', () => {
    chat.handleMessage(makeMsg({
      messageType: 'channel',
      channelId: ChannelId.Trade,
      text: 'Selling sword',
    }));
    expect(chat.getChannel(ChannelId.Trade)!.messages).toHaveLength(1);
    expect(chat.getChannel(ChannelId.Trade)!.messages[0].text).toBe('Selling sword');
  });

  it('switches active channel', () => {
    chat.setActiveChannel(ChannelId.Trade);
    expect(chat.activeChannelId).toBe(ChannelId.Trade);
    expect(chat.activeChannel?.name).toBe('Trade');
  });

  it('ignores switching to non-existent channel', () => {
    chat.setActiveChannel(9999);
    expect(chat.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
  });

  it('adds and removes channels', () => {
    chat.addChannel(100, 'Custom');
    expect(chat.getChannel(100)).toBeDefined();
    chat.removeChannel(100);
    expect(chat.getChannel(100)).toBeUndefined();
  });

  it('notifies channel subscribers when channels change', () => {
    const events: string[] = [];
    const unsubscribe = chat.subscribeChannels(() => events.push(chat.channelList.map(c => c.name).join(',')));

    chat.addChannel(100, 'Custom');
    chat.addChannel(100, 'Renamed');
    chat.removeChannel(100);
    unsubscribe();
    chat.addChannel(101, 'After unsubscribe');

    expect(events).toHaveLength(3);
    expect(events[0]).toContain('Custom');
    expect(events[1]).toContain('Renamed');
    expect(events[2]).not.toContain('Renamed');
  });

  it('preserves channel messages even when channel metadata has not arrived yet', () => {
    chat.handleMessage(makeMsg({
      messageType: 'channel',
      channelId: 100,
      text: 'Server channel text',
    }));

    expect(chat.getChannel(100)?.name).toBe('Channel 100');
    expect(chat.getChannel(100)?.messages[0].text).toBe('Server channel text');

    chat.addChannel(100, 'Server Events');
    expect(chat.getChannel(100)?.name).toBe('Server Events');
    expect(chat.getChannel(100)?.messages[0].text).toBe('Server channel text');
  });

  it('falls back to Default when active channel is removed', () => {
    chat.addChannel(100, 'Custom');
    chat.setActiveChannel(100);
    chat.removeChannel(100);
    expect(chat.activeChannelId).toBe(DEFAULT_CHANNEL_ID);
  });

  it('creates speech bubbles for Say messages with position', () => {
    chat.handleMessage(makeMsg({
      messageType: 'say',
      position: { x: 100, y: 200, z: 7 },
      text: 'Hi there!',
    }));
    expect(chat.speechBubbles).toHaveLength(1);
    expect(chat.speechBubbles[0].text).toBe('Hi there!');
    expect(chat.speechBubbles[0].x).toBe(100);
  });

  it('does not create speech bubbles for Channel messages', () => {
    chat.handleMessage(makeMsg({
      messageType: 'channel',
      channelId: ChannelId.Trade,
    }));
    expect(chat.speechBubbles).toHaveLength(0);
  });

  it('stacks what a speaker says on one tile into one bubble', () => {
    const t = Date.now();
    chat.handleMessage(makeMsg({
      messageType: 'say',
      position: { x: 100, y: 200, z: 7 },
      text: 'exura',
      timestamp: t,
    }));
    chat.handleMessage(makeMsg({
      messageType: 'say',
      position: { x: 100, y: 200, z: 7 },
      text: 'exura vita',
      timestamp: t + 500,
    }));
    expect(chat.speechBubbles).toHaveLength(1);
    expect(chat.speechBubbles[0].text).toBe('exura\nexura vita');

    // A different speaker gets their own bubble.
    chat.handleMessage(makeMsg({
      senderName: 'Other',
      messageType: 'say',
      position: { x: 101, y: 200, z: 7 },
      text: 'hi',
      timestamp: t + 600,
    }));
    expect(chat.speechBubbles).toHaveLength(2);
  });

  it.each(['say', 'whisper', 'yell', 'monsterSay'] as const)('leaves the words on the tile where they were said when the speaker walks on: %s (#945)', messageType => {
    const t = Date.now();
    const at = (y: number, z: number, text: string, after: number) =>
      chat.handleMessage(makeMsg({ messageType, position: { x: 100, y, z }, text, timestamp: t + after }));
    const said = () => chat.speechBubbles.map(({ y, z, text }) => [y, z, text]);
    at(200, 7, 'exura', 0);
    at(201, 7, 'utani hur', 500);
    at(201, 6, 'exiva', 900); // Up a ladder.
    expect(said()).toEqual([[200, 7, 'exura'], [201, 7, 'utani hur'], [201, 6, 'exiva']]);
    // Back on the first tile the next words join those that still stand there.
    at(200, 7, 'exura gran', 1000);
    expect(said()[0]).toEqual([200, 7, 'exura\nexura gran']);
    expect(chat.speechBubbles).toHaveLength(3);
    // Each goes in its own time: new words elsewhere do not keep the old ones.
    expect(chat.speechBubbles[1].expiresAt).toBe(t + 500 + (messageType === 'yell' ? 6000 : 3000));
  });

  it('drops an immediate duplicate spell echo but keeps a later genuine cast', () => {
    const t = Date.now();
    const spell = {
      senderName: 'Player', messageType: 'say' as const, text: 'exura',
      position: { x: 100, y: 200, z: 7 },
    };
    chat.handleMessage(makeMsg({ ...spell, timestamp: t }));
    chat.handleMessage(makeMsg({ ...spell, timestamp: t + 20 }));
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)?.messages).toHaveLength(1);
    expect(chat.speechBubbles[0].text).toBe('exura');

    chat.handleMessage(makeMsg({ ...spell, timestamp: t + 2000 }));
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)?.messages).toHaveLength(2);
    expect(chat.speechBubbles[0].text).toBe('exura\nexura');
  });

  it('drops a duplicate spell echo even when another creature speaks between it', () => {
    const t = Date.now();
    const spell = {
      senderName: 'Player', messageType: 'say' as const, text: 'exura',
      position: { x: 100, y: 200, z: 7 },
    };
    chat.handleMessage(makeMsg({ ...spell, timestamp: t }));
    chat.handleMessage(makeMsg({
      senderName: 'Rat', text: 'Grrr', timestamp: t + 10,
      position: { x: 101, y: 200, z: 7 },
    }));
    chat.handleMessage(makeMsg({ ...spell, timestamp: t + 20 }));

    expect(chat.getChannel(DEFAULT_CHANNEL_ID)?.messages.map((message) => message.text))
      .toEqual(['exura', 'Grrr']);
    expect(chat.speechBubbles.find((bubble) => bubble.senderName === 'Player')?.text).toBe('exura');
  });

  it('caps stacked lines at 10 and never shortens the remaining display time', () => {
    const t = Date.now();
    for (let i = 0; i < 14; i++) {
      chat.handleMessage(makeMsg({
        messageType: 'say',
        position: { x: 0, y: 0, z: 7 },
        text: `line${i}`,
        timestamp: t + i,
      }));
    }
    expect(chat.speechBubbles).toHaveLength(1);
    const lines = chat.speechBubbles[0].text.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe('line4'); // oldest fell off
    expect(lines[9]).toBe('line13');

    // A long text then a quick "hi" must not cut the long one short.
    chat.cleanupBubbles(t + 100000);
    chat.handleMessage(makeMsg({
      messageType: 'say', position: { x: 0, y: 0, z: 7 },
      text: 'x'.repeat(100), timestamp: t, // expires t + 6000
    }));
    chat.handleMessage(makeMsg({
      messageType: 'say', position: { x: 0, y: 0, z: 7 },
      text: 'hi', timestamp: t + 100, // own duration would end at t + 3100
    }));
    expect(chat.speechBubbles[0].expiresAt).toBe(t + 6000);
  });

  it('scales bubble duration with text length, doubled for yells', () => {
    const t = Date.now();
    const short = 'hi'; // floor: 3000ms
    const long = 'x'.repeat(100); // 100 × 60ms = 6000ms
    chat.handleMessage(makeMsg({
      messageType: 'say', position: { x: 0, y: 0, z: 7 }, text: short, timestamp: t,
    }));
    expect(chat.speechBubbles[0].expiresAt).toBe(t + 3000);
    chat.cleanupBubbles(t + 10000);

    chat.handleMessage(makeMsg({
      messageType: 'say', position: { x: 0, y: 0, z: 7 }, text: long, timestamp: t,
    }));
    expect(chat.speechBubbles[0].expiresAt).toBe(t + 6000);
    chat.cleanupBubbles(t + 10000);

    chat.handleMessage(makeMsg({
      messageType: 'yell', position: { x: 0, y: 0, z: 7 }, text: short, timestamp: t,
    }));
    expect(chat.speechBubbles[0].expiresAt).toBe(t + 6000);
  });

  it('cleans up expired speech bubbles', () => {
    const now = Date.now();
    chat.handleMessage(makeMsg({
      messageType: 'say',
      position: { x: 0, y: 0, z: 7 },
    }));
    expect(chat.speechBubbles).toHaveLength(1);

    // Simulate time passing
    chat.cleanupBubbles(now + 10000);
    expect(chat.speechBubbles).toHaveLength(0);
  });

  it('caps messages per channel', () => {
    for (let i = 0; i < 250; i++) {
      chat.handleMessage(makeMsg({ text: `msg ${i}` }));
    }
    expect(chat.getChannel(DEFAULT_CHANNEL_ID)!.messages.length).toBeLessThanOrEqual(200);
  });
});

describe('composeSpeech (classic on-screen format)', () => {
  function bubble(messageType: SpeakKind, text = 'exura'): SpeechBubble {
    return { senderName: 'Gurz', text, messageType, x: 0, y: 0, z: 7, expiresAt: 0 };
  }

  it('players speak yellow with the says:/whispers:/yells: prefix', () => {
    expect(composeSpeech(bubble('say')))
      .toEqual({ text: 'Gurz says:\nexura', monster: false });
    expect(composeSpeech(bubble('whisper')))
      .toEqual({ text: 'Gurz whispers:\nexura', monster: false });
    expect(composeSpeech(bubble('yell')))
      .toEqual({ text: 'Gurz yells:\nexura', monster: false });
  });

  it('a monster speaks on the map only, and counts as nothing unread (#899)', () => {
    const chat = new ChatManager();
    const said = {senderName: 'Orc', text: 'Grak brrretz!', messageType: 'monsterSay' as const, position: {x: 1, y: 2, z: 7}, timestamp: 1000};
    chat.handleMessage({...said, onMapOnly: true} as never);
    expect(chat.speechBubbles.map(b => b.text)).toEqual(['Grak brrretz!']);
    expect(chat.getChannel(0)?.messages ?? []).toEqual([]);
    // The same kind of message from an NPC or a script stays in the chat too.
    chat.handleMessage({...said, senderName: 'A Ghostly Voice'} as never);
    expect(chat.getChannel(0)?.messages).toHaveLength(1);
  });

  it('monsters get bare orange text, no prefix', () => {
    expect(composeSpeech(bubble('monsterSay', 'Grrr')))
      .toEqual({ text: 'Grrr', monster: true });
    expect(composeSpeech(bubble('monsterYell', 'GRAAR')))
      .toEqual({ text: 'GRAAR', monster: true });
  });

  it('stacked lines stay under one prefix', () => {
    expect(composeSpeech(bubble('say', 'exura\nexura vita')))
      .toEqual({ text: 'Gurz says:\nexura\nexura vita', monster: false });
  });
});
