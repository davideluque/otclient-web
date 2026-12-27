import { describe, expect, it } from 'vitest';
import { routeServerText } from '../lib/chat/serverTextRouting';
import * as chat76 from '../lib/net/7.6/chatProtocol';
import * as chat86 from '../lib/net/8.6/chatProtocol';

const place = (kind: Parameters<typeof routeServerText>[0], text: string) => {
  const { notice, preview, history } = routeServerText(kind, text);
  expect(history).toBe(true); // All of it is in the chat.
  return notice ? 'notice' : preview ? 'chat' : 'history';
};

describe('where a server message appears (#773)', () => {
  it.each([['7.6', chat76], ['8.60', chat86]] as const)('decides by the message class of %s', (_version, chat) => {
    const { TextMessageClass, textMessageKind } = chat;
    expect(place(textMessageKind(TextMessageClass.StatusSmall), 'You are exhausted.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.StatusSmall), 'There is no way.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.EventAdvance), 'You advanced from level 8 to level 9.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.StatusWarning), 'Server is saving.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.InfoDescription), 'You see a rat.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.InfoDescription), 'You see a book.\nYou read: ' + 'x'.repeat(2000))).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.InfoDescription), 'Loot of a rat: 3 gold coins.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.StatusDefault), 'You are poisoned.')).toBe('notice');
    expect(place(textMessageKind(TextMessageClass.EventDefault), 'You lose 3 hitpoints.')).toBe('history');
  });

  it('shows an important message also on a few lines, but not a whole page', () => {
    expect(place('warning', 'Two\nlines')).toBe('notice');
    expect(place('eventAdvance', 'x'.repeat(120))).toBe('notice');
    expect(place('eventAdvance', 'x'.repeat(200))).toBe('chat');
  });

  it('wraps short answers, keeps damage in history and leaves console text in chat', () => {
    expect(place('statusSmall', 'x'.repeat(80))).toBe('notice');
    expect(place('statusDefault', 'You lose 4 hitpoints.')).toBe('history');
    expect(place('consoleOrange', 'Welcome!')).toBe('chat');
    expect(place('statusSmall', 'Two\nlines')).toBe('notice');
  });
});
