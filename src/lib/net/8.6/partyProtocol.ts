import { OutputPacket } from '../common/OutputPacket';
import { ClientOp } from './opcodes';

/**
 * 0xA8 parseEnableSharedPartyExperience (protocolgame.cpp:3242): `U8 on`,
 * where only 1 turns it on. Game::playerEnableSharedPartyExperience ignores
 * players outside a party and Party::setSharedExperience anyone but the leader.
 */
export function buildSetSharedExperiencePacket(enabled: boolean): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.EnableSharedPartyExperience);
  out.addU8(enabled ? 1 : 0);
  return out;
}
