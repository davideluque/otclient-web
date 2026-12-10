import { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { MessageType } from '../common/types';
import type { ChatChannelInfo, ChatMessage, TextMessageEvent } from '../common/types';

// --- Incoming packet parsers ---

/**
 * Parse a CreatureSpeak packet (opcode 0xAA) from the server.
 */
export function parseCreatureSpeak(packet: InputPacket): ChatMessage {
  const senderName = packet.getString();
  const messageType = packet.getU8();

  let position: ChatMessage['position'];
  let channelId: ChatMessage['channelId'];

  switch (messageType) {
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
    messageType,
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
  out.addU8(MessageType.Say);
  out.addString(text);
  return out;
}

/**
 * Build a channel message packet.
 */
export function buildChannelMessagePacket(channelId: number, text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(MessageType.Channel);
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
  out.addU8(MessageType.PrivateTo);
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
  out.addU8(MessageType.Whisper);
  out.addString(text);
  return out;
}

/**
 * Build a yell packet.
 */
export function buildYellPacket(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x96);
  out.addU8(MessageType.Yell);
  out.addString(text);
  return out;
}

/** 0xB4 — U8 message class, then the text. */
export function parseTextMessage(packet: InputPacket): TextMessageEvent {
  const messageClass = packet.getU8();
  const text = packet.getString();
  return { messageClass, text };
}
