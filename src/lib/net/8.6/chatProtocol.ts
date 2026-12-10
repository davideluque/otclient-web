import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { MessageType } from '../common/types';
import type { ChatMessage, TextMessageEvent } from '../common/types';
import { ClientOp } from './opcodes';

/**
 * Tibia 8.60 chat. The wire speak and message classes are renumbered from
 * 7.6 (TFS const.h:307-341). Callers work in the canonical classes of
 * common/types MessageType (the 7.6 numbering), so incoming classes are
 * translated here and outgoing ones written in 8.60 numbering.
 */

/** SpeakClasses, const.h:307-327. */
export const SpeakClass = {
  Say: 1,
  Whisper: 2,
  Yell: 3,
  PrivatePlayerToNpc: 4,
  PrivateNpcToPlayer: 5,
  Private: 6,
  ChannelYellow: 7,
  ChannelWhite: 8,
  RuleViolationChannel: 9,
  RuleViolationAnswer: 10,
  RuleViolationContinue: 11,
  Broadcast: 12,
  ChannelRed: 13,
  PrivateRed: 14,
  ChannelOrange: 15,
  ChannelRedAnonymous: 17,
  MonsterSay: 19,
  MonsterYell: 20,
} as const;

/** MessageClasses, const.h:329-341. */
export const TextMessageClass = {
  StatusConsoleRed: 18,
  EventOrange: 19,
  StatusConsoleOrange: 20,
  StatusWarning: 21,
  EventAdvance: 22,
  EventDefault: 23,
  StatusDefault: 24,
  InfoDescription: 25,
  StatusSmall: 26,
  StatusConsoleBlue: 27,
} as const;

/**
 * 8.60 speak class → canonical MessageType. Private NPC talk has no 7.6
 * class: the NPC's line is local speech at a position (Say), as 7.6 NPCs
 * talked; the player's own line to an NPC is likewise Say.
 */
const SPEAK_TO_CANONICAL: Readonly<Record<number, number>> = {
  [SpeakClass.Say]: MessageType.Say,
  [SpeakClass.Whisper]: MessageType.Whisper,
  [SpeakClass.Yell]: MessageType.Yell,
  [SpeakClass.PrivatePlayerToNpc]: MessageType.Say,
  [SpeakClass.PrivateNpcToPlayer]: MessageType.Say,
  [SpeakClass.Private]: MessageType.PrivateFrom,
  [SpeakClass.ChannelYellow]: MessageType.Channel,
  [SpeakClass.ChannelWhite]: MessageType.Channel,
  [SpeakClass.RuleViolationChannel]: MessageType.RuleViolationChannel,
  [SpeakClass.RuleViolationAnswer]: MessageType.RuleViolationAnswer,
  [SpeakClass.RuleViolationContinue]: MessageType.RuleViolationContinue,
  [SpeakClass.Broadcast]: MessageType.Broadcast,
  [SpeakClass.ChannelRed]: MessageType.ChannelRed,
  [SpeakClass.PrivateRed]: MessageType.PrivateRed,
  [SpeakClass.ChannelOrange]: MessageType.ChannelOrange,
  [SpeakClass.ChannelRedAnonymous]: MessageType.ChannelRedAnonymous,
  [SpeakClass.MonsterSay]: MessageType.MonsterSay,
  [SpeakClass.MonsterYell]: MessageType.MonsterYell,
};

/** Canonical (7.6, jamera const76.h) text message classes. */
const Canonical76 = {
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

const TEXT_TO_CANONICAL: Readonly<Record<number, number>> = {
  [TextMessageClass.StatusConsoleRed]: Canonical76.StatusConsoleRed,
  [TextMessageClass.EventOrange]: Canonical76.StatusConsoleOrange,
  [TextMessageClass.StatusConsoleOrange]: Canonical76.StatusConsoleOrange,
  [TextMessageClass.StatusWarning]: Canonical76.StatusWarning,
  [TextMessageClass.EventAdvance]: Canonical76.EventAdvance,
  [TextMessageClass.EventDefault]: Canonical76.EventDefault,
  [TextMessageClass.StatusDefault]: Canonical76.StatusDefault,
  [TextMessageClass.InfoDescription]: Canonical76.InfoDescription,
  [TextMessageClass.StatusSmall]: Canonical76.StatusSmall,
  [TextMessageClass.StatusConsoleBlue]: Canonical76.StatusConsoleBlue,
};

/** The canonical class for an 8.60 text message class (unknown ones pass through). */
export function canonicalTextClass(wireClass: number): number {
  return TEXT_TO_CANONICAL[wireClass] ?? wireClass;
}

/** The canonical MessageType for an 8.60 speak class (unknown ones pass through). */
export function canonicalSpeakClass(wireClass: number): number {
  return SPEAK_TO_CANONICAL[wireClass] ?? wireClass;
}

/**
 * 0xAA. Every writer starts `U32 statementId, String name, U16 level,
 * U8 class` (sendCreatureSay :4317-4355, sendToChannel :4357-4388,
 * sendPrivateMessage :4390-4409, sendChannelMessage :3774-3801); what
 * follows depends on the class:
 * - positional classes (sendCreatureSay): `Position`, then text
 * - channel classes: `U16 channelId`, then text
 * - private / broadcast / rule-violation answers: text only
 * Rule-violation reports (class 9) carry a `U32` time before the text in
 * CipSoft's 8.60; this server never sends that class.
 */
export function parseCreatureSpeak(packet: InputPacket): ChatMessage {
  packet.getU32(); // statement id
  const senderName = packet.getString();
  packet.getU16(); // speaker level; not shown yet
  const wireClass = packet.getU8();

  let position: ChatMessage['position'];
  let channelId: ChatMessage['channelId'];
  switch (wireClass) {
    case SpeakClass.Say:
    case SpeakClass.Whisper:
    case SpeakClass.Yell:
    case SpeakClass.PrivateNpcToPlayer:
    case SpeakClass.MonsterSay:
    case SpeakClass.MonsterYell:
      position = packet.getPosition();
      break;
    case SpeakClass.ChannelYellow:
    case SpeakClass.ChannelWhite:
    case SpeakClass.ChannelRed:
    case SpeakClass.ChannelOrange:
    case SpeakClass.ChannelRedAnonymous:
      channelId = packet.getU16();
      break;
    case SpeakClass.RuleViolationChannel:
      packet.skip(4);
      break;
    default:
      break;
  }

  const text = packet.getString();
  return {
    senderName,
    messageType: canonicalSpeakClass(wireClass),
    text,
    position,
    channelId,
    timestamp: Date.now(),
  };
}

/** 0xB4 sendTextMessage (:3702-3717): `U8 class, String text`, class made canonical. */
export function parseTextMessage(packet: InputPacket): TextMessageEvent {
  const messageClass = canonicalTextClass(packet.getU8());
  const text = packet.getString();
  return { messageClass, text };
}

// --- Outgoing (parseSay :2998-3054) ---

function say(speakClass: number, write: (out: OutputPacket) => void): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Say);
  out.addU8(speakClass);
  write(out);
  return out;
}

export function buildSayPacket(text: string): OutputPacket {
  return say(SpeakClass.Say, (out) => out.addString(text));
}

export function buildWhisperPacket(text: string): OutputPacket {
  return say(SpeakClass.Whisper, (out) => out.addString(text));
}

export function buildYellPacket(text: string): OutputPacket {
  return say(SpeakClass.Yell, (out) => out.addString(text));
}

/** Channel speech: `U16 channelId` before the text (CHANNEL_Y). */
export function buildChannelMessagePacket(channelId: number, text: string): OutputPacket {
  return say(SpeakClass.ChannelYellow, (out) => {
    out.addU16(channelId);
    out.addString(text);
  });
}

/** Private message: the receiver's name before the text (TALKTYPE_PRIVATE). */
export function buildPrivateMessagePacket(recipientName: string, text: string): OutputPacket {
  return say(SpeakClass.Private, (out) => {
    out.addString(recipientName);
    out.addString(text);
  });
}

export function buildRequestChannels(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.RequestChannels);
  return out;
}

/**
 * Move refusals as Player::sendCancelMessage words them: MESSAGE_STATUS_SMALL
 * (player.h:1338-1343) with getReturnMessage's text (tools.cpp:1251-1517).
 * Checked against the canonical class.
 */
const MOVE_REFUSALS = new Set([
  'You cannot put more objects in this container.', 'This object is too heavy for you to carry.',
  'There is not enough room.', 'You cannot move this object.', 'You cannot take this object.',
  'You are too far away.', 'Destination is out of range.', 'There is no way.', 'Sorry, not possible.',
]);
export function isMoveRefusal(messageClass: number, text: string): boolean {
  return messageClass === Canonical76.StatusSmall && MOVE_REFUSALS.has(text);
}
