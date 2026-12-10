import { InputPacket } from '../common/InputPacket';
import type {
  CreatureMoveEvent,
  CreatureTurnEvent,
  CreatureHealthEvent,
  CreatureLightEvent,
  CreatureSpeedEvent,
  CreatureOutfitEvent,
} from '../common/types';

/**
 * Parse a creature move packet (opcode 0x6d).
 * The server sends the old position + stack index, then the new position.
 */
export function parseCreatureMove(packet: InputPacket): CreatureMoveEvent {
  const fromPos = packet.getPosition();
  const fromStack = packet.getU8();
  const toPos = packet.getPosition();

  return {
    type: 'move',
    creatureId: 0, // Not sent in move packet — must be looked up from tile
    fromX: fromPos.x,
    fromY: fromPos.y,
    fromZ: fromPos.z,
    fromStack,
    toX: toPos.x,
    toY: toPos.y,
    toZ: toPos.z,
  };
}

export function parseCreatureTurn(packet: InputPacket): CreatureTurnEvent {
  const creatureId = packet.getU32();
  const direction = packet.getU8();
  return { type: 'turn', creatureId, direction };
}

export function parseCreatureHealth(packet: InputPacket): CreatureHealthEvent {
  const creatureId = packet.getU32();
  const healthPercent = packet.getU8();
  return { type: 'health', creatureId, healthPercent };
}

export function parseCreatureLight(packet: InputPacket): CreatureLightEvent {
  const creatureId = packet.getU32();
  const lightLevel = packet.getU8();
  const lightColor = packet.getU8();
  return { type: 'light', creatureId, lightLevel, lightColor };
}

export function parseCreatureSpeed(packet: InputPacket): CreatureSpeedEvent {
  const creatureId = packet.getU32();
  const speed = packet.getU16();
  return { type: 'speed', creatureId, speed };
}

export function parseCreatureOutfit(packet: InputPacket): CreatureOutfitEvent {
  const creatureId = packet.getU32();
  // 7.6 sends lookType as a single byte; lookType 0 ("looks like an
  // item", or invisible as item 0) is followed by a U16 item client ID
  // instead of the four color bytes. Misreading either form shifts every
  // later read in the frame.
  const lookType = packet.getU8();
  let head = 0, body = 0, legs = 0, feet = 0;
  let lookTypeEx: number | undefined;
  if (lookType !== 0) {
    head = packet.getU8();
    body = packet.getU8();
    legs = packet.getU8();
    feet = packet.getU8();
  } else {
    lookTypeEx = packet.getU16();
  }
  return { type: 'outfit', creatureId, lookType, head, body, legs, feet, ...(lookTypeEx && { lookTypeEx }) };
}
