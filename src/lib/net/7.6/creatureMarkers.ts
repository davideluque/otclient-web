import type { InputPacket } from '../common/InputPacket';
import type { CreatureMarkerUpdate, CreatureMarkers } from '../common/types';

// Jamera const76.h and Player::getPartyShield (the viewing player's relationship).
const skulls = [undefined, 'Yellow', 'Green', 'White', 'Red'] as const;
const shields = [undefined, 'Inviting you', 'Invited', 'Member', 'Leader'] as const;
export const skullAt = (code: number): CreatureMarkers['skull'] => skulls[code];
export const shieldAt = (code: number): CreatureMarkers['shield'] => shields[code];

export function parseSkull(packet: InputPacket): CreatureMarkerUpdate {
  return {creatureId: packet.getU32(), markers: {skull: skullAt(packet.getU8())}};
}

export function parseShield(packet: InputPacket): CreatureMarkerUpdate {
  return {creatureId: packet.getU32(), markers: {shield: shieldAt(packet.getU8())}};
}
