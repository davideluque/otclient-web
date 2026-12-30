import { describe, it, expect } from 'vitest';
import {
  parseCreatureSpeak,
  parseChannelOpen,
  parseChannelClose,
  buildSayPacket,
  buildChannelMessagePacket,
  buildPrivateMessagePacket,
  buildWhisperPacket,
  buildYellPacket,
} from '../../lib/net/7.6/chatProtocol';
import { MessageType, isMoveRefusal, parseTextMessage, speakKind, textMessageKind } from '../../lib/net/7.6/chatProtocol';
import type { SpeakKind, TextMessageKind } from '../../lib/net/common/types';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';

describe('parseCreatureSpeak', () => {
  it('parses a Say message with position', () => {
    const out = new OutputPacket();
    out.addString('Player1');
    out.addU8(MessageType.Say);
    out.addPosition(32000, 32000, 7);
    out.addString('Hello!');

    const msg = parseCreatureSpeak(new InputPacket(out.toArrayBuffer()));
    expect(msg.senderName).toBe('Player1');
    expect(msg).not.toHaveProperty('level');
    expect(msg.messageType).toBe('say');
    expect(msg.text).toBe('Hello!');
    expect(msg.position).toEqual({ x: 32000, y: 32000, z: 7 });
    expect(msg.channelId).toBeUndefined();
  });

  it('parses a Channel message with channel ID', () => {
    const out = new OutputPacket();
    out.addString('Trader');
    out.addU8(MessageType.Channel);
    out.addU16(5); // Trade channel
    out.addString('Selling sword!');

    const msg = parseCreatureSpeak(new InputPacket(out.toArrayBuffer()));
    expect(msg.senderName).toBe('Trader');
    expect(msg.messageType).toBe('channel');
    expect(msg.channelId).toBe(5);
    expect(msg.text).toBe('Selling sword!');
    expect(msg.position).toBeUndefined();
  });

  it('parses a Private message', () => {
    const out = new OutputPacket();
    out.addString('Friend');
    out.addU8(MessageType.PrivateFrom);
    out.addString('Hey, meet me at depot');

    const msg = parseCreatureSpeak(new InputPacket(out.toArrayBuffer()));
    expect(msg.senderName).toBe('Friend');
    expect(msg.messageType).toBe('privateFrom');
    expect(msg.text).toBe('Hey, meet me at depot');
  });

  it('parses a Monster yell', () => {
    const out = new OutputPacket();
    out.addString('Demon');
    out.addU8(MessageType.MonsterYell);
    out.addPosition(100, 200, 7);
    out.addString('GRRR!');

    const msg = parseCreatureSpeak(new InputPacket(out.toArrayBuffer()));
    expect(msg.senderName).toBe('Demon');
    expect(msg.messageType).toBe('monsterYell');
    expect(msg.text).toBe('GRRR!');
    expect(msg.position).toBeDefined();
  });
});

describe('channel metadata packets', () => {
  it('parses a server-opened channel', () => {
    const out = new OutputPacket();
    out.addU16(4);
    out.addString('Game Chat');

    expect(parseChannelOpen(new InputPacket(out.toArrayBuffer()))).toEqual({
      id: 4,
      name: 'Game Chat',
    });
  });

  it('parses a server-closed channel id', () => {
    const out = new OutputPacket();
    out.addU16(4);

    expect(parseChannelClose(new InputPacket(out.toArrayBuffer()))).toBe(4);
  });
});

describe('outgoing chat packets', () => {
  it('builds Say packet', () => {
    const pkt = buildSayPacket('Hello world');
    const inp = new InputPacket(pkt.toArrayBuffer());
    expect(inp.getU8()).toBe(0x96);
    expect(inp.getU8()).toBe(MessageType.Say);
    expect(inp.getString()).toBe('Hello world');
  });

  it('builds Channel message packet', () => {
    const pkt = buildChannelMessagePacket(5, 'Selling rune');
    const inp = new InputPacket(pkt.toArrayBuffer());
    expect(inp.getU8()).toBe(0x96);
    expect(inp.getU8()).toBe(MessageType.Channel);
    expect(inp.getU16()).toBe(5);
    expect(inp.getString()).toBe('Selling rune');
  });

  it('builds Private message packet', () => {
    const pkt = buildPrivateMessagePacket('Friend', 'Hi!');
    const inp = new InputPacket(pkt.toArrayBuffer());
    expect(inp.getU8()).toBe(0x96);
    expect(inp.getU8()).toBe(MessageType.PrivateTo);
    expect(inp.getString()).toBe('Friend');
    expect(inp.getString()).toBe('Hi!');
  });

  it('builds Whisper packet', () => {
    const pkt = buildWhisperPacket('psst');
    const inp = new InputPacket(pkt.toArrayBuffer());
    expect(inp.getU8()).toBe(0x96);
    expect(inp.getU8()).toBe(MessageType.Whisper);
    expect(inp.getString()).toBe('psst');
  });

  it('builds Yell packet', () => {
    const pkt = buildYellPacket('HELP');
    const inp = new InputPacket(pkt.toArrayBuffer());
    expect(inp.getU8()).toBe(0x96);
    expect(inp.getU8()).toBe(MessageType.Yell);
    expect(inp.getString()).toBe('HELP');
  });
});

describe('7.6 kinds (const76.h)', () => {
  it('maps every speak class to its kind', () => {
    const cases: Array<[number, SpeakKind]> = [
      [0x01, 'say'], [0x02, 'whisper'], [0x03, 'yell'], [0x04, 'privateFrom'], [0x05, 'channel'],
      [0x06, 'ruleViolationChannel'], [0x07, 'ruleViolationAnswer'], [0x08, 'ruleViolationContinue'],
      [0x09, 'broadcast'], [0x0a, 'channelRed'], [0x0b, 'privateRed'], [0x0c, 'channelOrange'],
      [0x0e, 'channelRedAnonymous'], [0x10, 'monsterSay'], [0x11, 'monsterYell'], [0x0d, 'unknown'],
    ];
    for (const [wire, kind] of cases) expect(speakKind(wire)).toBe(kind);
  });

  it('maps every text message class to its kind', () => {
    const cases: Array<[number, TextMessageKind]> = [
      [0x01, 'consoleYellow'], [0x04, 'consoleLightBlue'], [0x11, 'consoleOrange'], [0x12, 'warning'],
      [0x13, 'eventAdvance'], [0x14, 'eventDefault'], [0x15, 'statusDefault'], [0x16, 'infoDescription'],
      [0x17, 'statusSmall'], [0x18, 'consoleBlue'], [0x19, 'consoleRed'], [0x1a, 'unknown'],
    ];
    for (const [wire, kind] of cases) expect(textMessageKind(wire)).toBe(kind);
  });

  it('parses 0xB4 into a kind and checks move refusals by kind', () => {
    const out = new OutputPacket();
    out.addU8(0x13);
    out.addString('You are dead.');
    expect(parseTextMessage(new InputPacket(out.toArrayBuffer()))).toEqual({ messageClass: 'eventAdvance', text: 'You are dead.' });
    expect(isMoveRefusal('statusSmall', 'There is no way.')).toBe(true);
    expect(isMoveRefusal('statusDefault', 'There is no way.')).toBe(false);
    expect(isMoveRefusal('statusSmall', 'Sorry, not possible.')).toBe(false);
  });

  it('writes the 7.6 speak class bytes for outgoing speech', () => {
    expect([...buildSayPacket('a').toUint8Array()].slice(0, 2)).toEqual([0x96, 0x01]);
    expect([...buildWhisperPacket('a').toUint8Array()].slice(0, 2)).toEqual([0x96, 0x02]);
    expect([...buildYellPacket('a').toUint8Array()].slice(0, 2)).toEqual([0x96, 0x03]);
    expect([...buildPrivateMessagePacket('B', 'a').toUint8Array()].slice(0, 2)).toEqual([0x96, 0x04]);
    expect([...buildChannelMessagePacket(5, 'a').toUint8Array()].slice(0, 4)).toEqual([0x96, 0x05, 5, 0]);
  });
});
