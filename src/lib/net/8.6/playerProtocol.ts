import type { InputPacket } from '../common/InputPacket';
import type { PlayerStats } from '../common/types';

/**
 * Tibia 8.60 player-state packets as TFS 1.8 Downgrade 8.60 writes them for
 * a plain client. Skills (0xA1), self-appear (0x0A) and cancel-walk (0xB5)
 * keep their 7.6 layouts and are reused from there.
 */

/**
 * 0xA0 AddPlayerStats (protocolgame.cpp:7158-7230), plain client — 32 bytes:
 * `U32 health, U32 maxHealth, U32 freeCapacity, U32 experience, U16 level,
 * U8 level%, U32 mana, U32 maxMana, U8 magicLevel, U8 magicLevel%, U8 soul,
 * U16 staminaMinutes`.
 *
 * Health and mana are U32 here, where CipSoft's 8.60 sends U16. Capacity
 * is in hundredths of an ounce (Player::getFreeCapacity, the item-weight
 * unit); PlayerStats carries whole ounces like 7.6, so it is divided down.
 * Stamina has no PlayerStats field yet and is read past.
 */
export function parsePlayerStats(packet: InputPacket): PlayerStats {
  const health = packet.getU32();
  const maxHealth = packet.getU32();
  const capacity = Math.floor(packet.getU32() / 100);
  const experience = packet.getU32();
  const level = packet.getU16();
  const levelPercent = packet.getU8();
  const mana = packet.getU32();
  const maxMana = packet.getU32();
  const magicLevel = packet.getU8();
  const magicLevelPercent = packet.getU8();
  const soul = packet.getU8();
  packet.getU16(); // stamina minutes
  return {
    health, maxHealth, capacity, experience, level, levelPercent,
    mana, maxMana, magicLevel, magicLevelPercent, soul,
  };
}

/** 0xA2 sendIcons(uint16_t) (:3803-3809): a U16 condition bitmask. */
export function parsePlayerIcons(packet: InputPacket): number {
  return packet.getU16();
}

/** 0xA3 sendCancelTarget (:4411-4417): always `U32 0`. */
export function parseCancelTarget(packet: InputPacket): void {
  packet.getU32();
}
