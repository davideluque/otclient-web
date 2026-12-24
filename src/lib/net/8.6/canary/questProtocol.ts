import type { InputPacket } from '../../common/InputPacket';
import { OutputPacket } from '../../common/OutputPacket';
import type { QuestInfo, QuestMissions } from '../../common/types';
import { CanaryClientOp } from './opcodes';

export function buildRequestQuestLog(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(CanaryClientOp.RequestQuestLog);
  return out;
}

export function buildRequestQuest(questId: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(CanaryClientOp.RequestQuestLine);
  out.addU16(questId);
  return out;
}

/** 0xF0 */
export function parseQuestLog(packet: InputPacket): QuestInfo[] {
  const quests: QuestInfo[] = [];
  for (let left = packet.getU16(); left > 0; left--) {
    quests.push({ id: packet.getU16(), name: packet.getString(), completed: packet.getU8() !== 0 });
  }
  return quests;
}

/** 0xF1 */
export function parseQuestMissions(packet: InputPacket): QuestMissions {
  const questId = packet.getU16();
  const missions: QuestMissions['missions'] = [];
  for (let left = packet.getU8(); left > 0; left--) {
    missions.push({ name: packet.getString(), description: packet.getString() });
  }
  return { questId, missions };
}
