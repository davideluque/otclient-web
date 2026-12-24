import type { InputPacket } from '../../common/InputPacket';
import type { PlayerStats } from '../../common/types';

/** 0xA0, 24 bytes. Health and mana have 16 bits, so the server caps them at 65,535. */
export function parsePlayerStats(packet: InputPacket): PlayerStats {
  const health = packet.getU16();
  const maxHealth = packet.getU16();
  const capacity = Math.floor(packet.getU32() / 100); // hundredths of an ounce
  const experience = packet.getU32();
  const level = packet.getU16();
  const levelPercent = packet.getU8();
  const mana = packet.getU16();
  const maxMana = packet.getU16();
  const magicLevel = packet.getU8();
  const magicLevelPercent = packet.getU8();
  const soul = packet.getU8();
  packet.getU16(); // stamina minutes; not shown yet
  return {
    health, maxHealth, capacity, experience, level, levelPercent,
    mana, maxMana, magicLevel, magicLevelPercent, soul,
  };
}
