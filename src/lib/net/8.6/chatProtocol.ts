import { cannotUse, usedItem } from '../common/itemUseText';
import { restartSeconds } from '../7.6/restart';
import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import type {
  ChatChannelInfo, ChatMessage, SpeakKind, TextMessageEvent, TextMessageKind,
} from '../common/types';
import { ClientOp } from './opcodes';

/**
 * Tibia 8.60 chat. The wire speak and message classes are renumbered from
 * 7.6 (TFS const.h:307-341); incoming classes become SpeakKind /
 * TextMessageKind here and outgoing kinds are written in 8.60 numbering.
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
 * No server tabs from login: TFS 8.60's channels (data/scripts/chatchannels:
 * Tutor 2, World Chat 3, English Chat 4, Advertising 5, ...) are picked
 * from the channel list (0x97 → 0xAB) and joined on request (0x98 → 0xAC).
 */
export const PUBLIC_CHANNELS: readonly ChatChannelInfo[] = [];

/**
 * 8.60 speak class → kind. Private NPC talk is local speech at a position
 * (`say`), as 7.6 NPCs talked; the player's own line to an NPC is likewise
 * `say`. White channel text is shown as plain channel text.
 */
const SPEAK_KINDS: Readonly<Record<number, SpeakKind>> = {
  [SpeakClass.Say]: 'say',
  [SpeakClass.Whisper]: 'whisper',
  [SpeakClass.Yell]: 'yell',
  [SpeakClass.PrivatePlayerToNpc]: 'say',
  [SpeakClass.PrivateNpcToPlayer]: 'say',
  [SpeakClass.Private]: 'privateFrom',
  [SpeakClass.ChannelYellow]: 'channel',
  [SpeakClass.ChannelWhite]: 'channel',
  [SpeakClass.RuleViolationChannel]: 'ruleViolationChannel',
  [SpeakClass.RuleViolationAnswer]: 'ruleViolationAnswer',
  [SpeakClass.RuleViolationContinue]: 'ruleViolationContinue',
  [SpeakClass.Broadcast]: 'broadcast',
  [SpeakClass.ChannelRed]: 'channelRed',
  [SpeakClass.PrivateRed]: 'privateRed',
  [SpeakClass.ChannelOrange]: 'channelOrange',
  [SpeakClass.ChannelRedAnonymous]: 'channelRedAnonymous',
  [SpeakClass.MonsterSay]: 'monsterSay',
  [SpeakClass.MonsterYell]: 'monsterYell',
};

/** Outgoing speak classes the client writes, by kind (parseSay :2998-3054). */
const SPEAK_WIRE: Readonly<Partial<Record<SpeakKind, number>>> = {
  say: SpeakClass.Say,
  whisper: SpeakClass.Whisper,
  yell: SpeakClass.Yell,
  privateTo: SpeakClass.Private,
  channel: SpeakClass.ChannelYellow,
};

/** 8.60 text class → kind; the orange event line shows as console orange. */
const TEXT_KINDS: Readonly<Record<number, TextMessageKind>> = {
  [TextMessageClass.StatusConsoleRed]: 'consoleRed',
  [TextMessageClass.EventOrange]: 'consoleOrange',
  [TextMessageClass.StatusConsoleOrange]: 'consoleOrange',
  [TextMessageClass.StatusWarning]: 'warning',
  [TextMessageClass.EventAdvance]: 'eventAdvance',
  [TextMessageClass.EventDefault]: 'eventDefault',
  [TextMessageClass.StatusDefault]: 'statusDefault',
  [TextMessageClass.InfoDescription]: 'infoDescription',
  [TextMessageClass.StatusSmall]: 'statusSmall',
  [TextMessageClass.StatusConsoleBlue]: 'consoleBlue',
};

/** The kind of an 8.60 text message class. */
export function textMessageKind(wireClass: number): TextMessageKind {
  return TEXT_KINDS[wireClass] ?? 'unknown';
}

/** The kind of an 8.60 speak class. */
export function speakKind(wireClass: number): SpeakKind {
  return SPEAK_KINDS[wireClass] ?? 'unknown';
}

/** The 8.60 speak class the client writes for `kind`. */
function speakWire(kind: SpeakKind): number {
  const wire = SPEAK_WIRE[kind];
  if (wire === undefined) throw new Error(`8.60 has no outgoing speak class for '${kind}'`);
  return wire;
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
  const level = packet.getU16();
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
    ...(level > 0 ? { level } : null),
    messageType: speakKind(wireClass),
    text,
    position,
    channelId,
    timestamp: Date.now(),
    ...(wireClass === SpeakClass.PrivateNpcToPlayer ? { toPlayer: true } : null),
  };
}

/** 0xB4 sendTextMessage (:3702-3717): `U8 class, String text`, class made a kind. */
export function parseTextMessage(packet: InputPacket): TextMessageEvent {
  const messageClass = textMessageKind(packet.getU8());
  const text = packet.getString();
  if (cannotUse(messageClass, text)) return { messageClass, text, cannotUse: true };
  const itemUse = usedItem(messageClass, text);
  if (itemUse) return { messageClass, text, itemUse };
  const restart = messageClass === 'warning' ? restartSeconds(text) : undefined;
  return restart === undefined ? { messageClass, text } : { messageClass, text, restartSeconds: restart };
}

// --- Outgoing (parseSay :2998-3054) ---

function say(kind: SpeakKind, write: (out: OutputPacket) => void): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Say);
  out.addU8(speakWire(kind));
  write(out);
  return out;
}

export function buildSayPacket(text: string): OutputPacket {
  return say('say', (out) => out.addString(text));
}

/** Heard by the NPCs around and by nobody else (TALKTYPE_PRIVATE_PN). */
export function buildSayToNpcPacket(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Say);
  out.addU8(SpeakClass.PrivatePlayerToNpc);
  out.addString(text);
  return out;
}

/** The player closed the talk with the NPCs (ClientCloseNpcChannel). */
export function buildCloseNpcTalkPacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(0x9e);
  return out;
}

export function buildWhisperPacket(text: string): OutputPacket {
  return say('whisper', (out) => out.addString(text));
}

export function buildYellPacket(text: string): OutputPacket {
  return say('yell', (out) => out.addString(text));
}

/** Channel speech: `U16 channelId` before the text (CHANNEL_Y). */
export function buildChannelMessagePacket(channelId: number, text: string): OutputPacket {
  return say('channel', (out) => {
    out.addU16(channelId);
    out.addString(text);
  });
}

/** Private message: the receiver's name before the text (TALKTYPE_PRIVATE). */
export function buildPrivateMessagePacket(recipientName: string, text: string): OutputPacket {
  return say('privateTo', (out) => {
    out.addString(recipientName);
    out.addString(text);
  });
}


/**
 * Move refusals as Player::sendCancelMessage words them: MESSAGE_STATUS_SMALL
 * (player.h:1338-1343) with getReturnMessage's text (tools.cpp:1251-1517).
 */
const MOVE_REFUSALS = new Set([
  'You cannot put more objects in this container.', 'This object is too heavy for you to carry.',
  'There is not enough room.', 'You cannot move this object.', 'You cannot take this object.',
  'You are too far away.', 'Destination is out of range.', 'There is no way.', 'Sorry, not possible.',
  'You are not the owner.',
]);
export function isMoveRefusal(messageClass: TextMessageKind, text: string): boolean {
  return messageClass === 'statusSmall' && MOVE_REFUSALS.has(text);
}
