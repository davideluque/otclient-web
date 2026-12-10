import { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import type {
  ChatChannelInfo, ChatMessage, SpeakKind, TextMessageEvent, TextMessageKind,
} from '../common/types';

// --- 7.6 wire numbering ---

/**
 * 7.6 SpeakClasses, verified against the jamera server's const76.h. These
 * are NOT the 8.x values (8.x shifted Channel to 0x07 and the monster
 * classes to 0x13/0x14); callers outside net/ use SpeakKind instead.
 */
export const MessageType = {
  Say: 0x01,
  Whisper: 0x02,
  Yell: 0x03,
  PrivateFrom: 0x04,
  // 7.6 has a single private speak class for both directions.
  PrivateTo: 0x04,
  Channel: 0x05, // yellow
  RuleViolationChannel: 0x06,
  RuleViolationAnswer: 0x07,
  RuleViolationContinue: 0x08,
  Broadcast: 0x09,
  ChannelRed: 0x0a, // #c
  PrivateRed: 0x0b, // @name@
  ChannelOrange: 0x0c,
  ChannelRedAnonymous: 0x0e, // #d — sent with an empty sender name
  MonsterSay: 0x10,
  MonsterYell: 0x11,
} as const;
export type MessageType = (typeof MessageType)[keyof typeof MessageType];

/** 7.6 TextMessage classes (const76.h MSG_*). */
export const TextMessageClass = {
  StatusConsoleYellow: 0x01,
  StatusConsoleLightBlue: 0x04,
  StatusConsoleOrange: 0x11,
  StatusWarning: 0x12,
  EventAdvance: 0x13,
  EventDefault: 0x14,
  StatusDefault: 0x15,
  InfoDescription: 0x16,
  StatusSmall: 0x17,
  StatusConsoleBlue: 0x18,
  StatusConsoleRed: 0x19,
} as const;

/** Well-known 7.6 channel ids. */
export const ChannelId = {
  GameChat: 7,
  Trade: 5,
  RLChat: 6,
  Help: 8,
  Private: 0xffff,
} as const;
export type ChannelId = (typeof ChannelId)[keyof typeof ChannelId];

/** Server channels shown as tabs from login (7.6 opens them without a request). */
export const PUBLIC_CHANNELS: readonly ChatChannelInfo[] = [
  { id: ChannelId.GameChat, name: 'Game Chat' },
  { id: ChannelId.Trade, name: 'Trade' },
  { id: ChannelId.Help, name: 'Help' },
];

const SPEAK_KINDS: Readonly<Record<number, SpeakKind>> = {
  [MessageType.Say]: 'say',
  [MessageType.Whisper]: 'whisper',
  [MessageType.Yell]: 'yell',
  [MessageType.PrivateFrom]: 'privateFrom',
  [MessageType.Channel]: 'channel',
  [MessageType.RuleViolationChannel]: 'ruleViolationChannel',
  [MessageType.RuleViolationAnswer]: 'ruleViolationAnswer',
  [MessageType.RuleViolationContinue]: 'ruleViolationContinue',
  [MessageType.Broadcast]: 'broadcast',
  [MessageType.ChannelRed]: 'channelRed',
  [MessageType.PrivateRed]: 'privateRed',
  [MessageType.ChannelOrange]: 'channelOrange',
  [MessageType.ChannelRedAnonymous]: 'channelRedAnonymous',
  [MessageType.MonsterSay]: 'monsterSay',
  [MessageType.MonsterYell]: 'monsterYell',
};

/** Outgoing speak classes the client writes, by kind. */
const SPEAK_WIRE: Readonly<Partial<Record<SpeakKind, number>>> = {
  say: MessageType.Say,
  whisper: MessageType.Whisper,
  yell: MessageType.Yell,
  privateTo: MessageType.PrivateTo,
  channel: MessageType.Channel,
};

const TEXT_KINDS: Readonly<Record<number, TextMessageKind>> = {
  [TextMessageClass.StatusConsoleYellow]: 'consoleYellow',
  [TextMessageClass.StatusConsoleLightBlue]: 'consoleLightBlue',
  [TextMessageClass.StatusConsoleOrange]: 'consoleOrange',
  [TextMessageClass.StatusWarning]: 'warning',
  [TextMessageClass.EventAdvance]: 'eventAdvance',
  [TextMessageClass.EventDefault]: 'eventDefault',
  [TextMessageClass.StatusDefault]: 'statusDefault',
  [TextMessageClass.InfoDescription]: 'infoDescription',
  [TextMessageClass.StatusSmall]: 'statusSmall',
  [TextMessageClass.StatusConsoleBlue]: 'consoleBlue',
  [TextMessageClass.StatusConsoleRed]: 'consoleRed',
};

/** The kind of a 7.6 speak class. */
export function speakKind(wireClass: number): SpeakKind {
  return SPEAK_KINDS[wireClass] ?? 'unknown';
}

/** The kind of a 7.6 text message class. */
export function textMessageKind(wireClass: number): TextMessageKind {
  return TEXT_KINDS[wireClass] ?? 'unknown';
}

/** The 7.6 speak class the client writes for `kind`. */
function speakWire(kind: SpeakKind): number {
  const wire = SPEAK_WIRE[kind];
  if (wire === undefined) throw new Error(`7.6 has no outgoing speak class for '${kind}'`);
  return wire;
}

// --- Incoming packet parsers ---

/**
 * Parse a CreatureSpeak packet (opcode 0xAA) from the server.
 */
export function parseCreatureSpeak(packet: InputPacket): ChatMessage {
  const senderName = packet.getString();
  const wireClass = packet.getU8();

  let position: ChatMessage['position'];
  let channelId: ChatMessage['channelId'];

  switch (wireClass) {
    case MessageType.Say:
    case MessageType.Whisper:
    case MessageType.Yell:
    case MessageType.MonsterSay:
    case MessageType.MonsterYell:
      position = packet.getPosition();
      break;
    case MessageType.Channel:
    case MessageType.ChannelRed:
    case MessageType.ChannelOrange:
    case MessageType.ChannelRedAnonymous:
      channelId = packet.getU16();
      break;
    case MessageType.RuleViolationChannel:
      packet.skip(4); // elapsed-seconds U32; nothing renders it yet
      break;
    case MessageType.PrivateFrom:
    case MessageType.PrivateRed:
    case MessageType.Broadcast:
    case MessageType.RuleViolationAnswer:
    case MessageType.RuleViolationContinue:
      // No extra data
      break;
  }

  const text = packet.getString();

  return {
    senderName,
    messageType: speakKind(wireClass),
    text,
    position,
    channelId,
    timestamp: Date.now(),
  };
}

export function parseChannelOpen(packet: InputPacket): ChatChannelInfo {
  return {
    id: packet.getU16(),
    name: packet.getString(),
  };
}

export function parseChannelClose(packet: InputPacket): number {
  return packet.getU16();
}

// --- Outgoing packet builders ---

export function buildRequestChannels(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x97);
  return out;
}

/**
 * Build a Say packet (local chat on the map).
 */
export function buildSayPacket(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96); // ClientOp.Say
  out.addU8(speakWire('say'));
  out.addString(text);
  return out;
}

/**
 * Build a channel message packet.
 */
export function buildChannelMessagePacket(channelId: number, text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(speakWire('channel'));
  out.addU16(channelId);
  out.addString(text);
  return out;
}

/**
 * Build a private message packet.
 */
export function buildPrivateMessagePacket(recipientName: string, text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(speakWire('privateTo'));
  out.addString(recipientName);
  out.addString(text);
  return out;
}

/**
 * Build a whisper packet.
 */
export function buildWhisperPacket(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(speakWire('whisper'));
  out.addString(text);
  return out;
}

/**
 * Build a yell packet.
 */
export function buildYellPacket(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(speakWire('yell'));
  out.addString(text);
  return out;
}

/** 0xB4 — U8 message class (made a kind), then the text. */
export function parseTextMessage(packet: InputPacket): TextMessageEvent {
  const messageClass = textMessageKind(packet.getU8());
  const text = packet.getString();
  return { messageClass, text };
}

/**
 * Move refusals as Protocol76::sendCancel words them: MSG_STATUS_SMALL
 * (const76.h) with the server's cancel text.
 */
const MOVE_REFUSALS = new Set([
  'You cannot put more objects in this container.', 'This object is too heavy.',
  'There is not enough room.', 'You cannot move this object.', 'You cannot pickup this object.',
  'Too far away.', 'Destination is out of reach.', 'There is no way.', 'This is impossible.',
]);
export function isMoveRefusal(messageClass: TextMessageKind, text: string): boolean {
  return messageClass === 'statusSmall' && MOVE_REFUSALS.has(text);
}
