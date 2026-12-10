import type { InputPacket } from '../common/InputPacket';
import type { DistanceShotEvent, MagicEffectEvent } from '../common/types';

/**
 * This server writes effect and missile ids as U16 for every client
 * (CipSoft's 8.60 uses U8): sendMagicEffect :4577-4596 and
 * sendDistanceShoot :4564-4575. The trailing effect-source byte is
 * Fonticak-only (shouldSendEffectSource). Animated text (0x84) and the
 * creature square (0x86) keep their 7.6 layouts.
 */

/** 0x83: `Position, U16 effect`. */
export function parseMagicEffect(packet: InputPacket): MagicEffectEvent {
  const { x, y, z } = packet.getPosition();
  return { x, y, z, effectId: packet.getU16() };
}

/** 0x85: `Position from, Position to, U16 missile`. */
export function parseDistanceShot(packet: InputPacket): DistanceShotEvent {
  const from = packet.getPosition();
  const to = packet.getPosition();
  return {
    fromX: from.x, fromY: from.y, fromZ: from.z,
    toX: to.x, toY: to.y, toZ: to.z,
    missileId: packet.getU16(),
  };
}
