import type { InputPacket } from '../common/InputPacket';
import type { MapCreature, MapThing, TileTransform } from '../common/types';
import {
  CREATURE_KNOWN,
  CREATURE_UNKNOWN,
  TRANSFORM_TURN,
  createTileStreamReaders,
  parseItem,
} from '../7.6/mapParser';
import { parseCreatureTurn } from '../7.6/creatureParser';
import { parseCreature } from './creatureParser';

/**
 * Tibia 8.60 map reads. The tile stream (skip markers, 0x61/0x62 creature
 * markers, items as `U16 id + count/fluid byte`) is the 7.6 one
 * (GetMapDescription / GetFloorDescription / GetTileDescription,
 * protocolgame.cpp:2347-2406; NetworkMessage::addItem, networkmessage.cpp:
 * 219-279, with no tier or container-type byte for a plain client), so the
 * 7.6 readers are reused with the 8.60 creature block. What changed is that
 * tile add / transform carry the stack position.
 */
export function createMapReaders(parseCreature: (packet: InputPacket, isNew: boolean) => MapCreature) {
  /**
   * 0x6A payload after the position (sendAddTileItem :5176-5192,
   * sendAddCreature :5300-5310): `U8 stackpos`, then an item or a creature
   * block.
   */
  function parseTileAdd(packet: InputPacket): { thing: MapThing; stackPos: number } {
    const stackPos = packet.getU8();
    const peek = packet.peekU16();
    if (peek === CREATURE_KNOWN || peek === CREATURE_UNKNOWN) {
      packet.getU16();
      return { stackPos, thing: { kind: 'creature', creature: parseCreature(packet, peek === CREATURE_UNKNOWN) } };
    }
    return { stackPos, thing: { kind: 'item', item: parseItem(packet) } };
  }

  /**
   * 0x6B payload after the position: `U8 stackpos`, then one of
   * - `U16 0x63, U32 id, U8 direction` — a turn (sendCreatureTurn :4295-4315)
   * - a 0x61/0x62 creature block (sendUpdateTileCreature :5233-5252)
   * - an item (sendUpdateTileItem :5194-5210)
   */
  function parseTileTransform(packet: InputPacket): { stackPos: number; change: TileTransform } {
    const stackPos = packet.getU8();
    const peek = packet.peekU16();
    if (peek === TRANSFORM_TURN) {
      packet.getU16();
      const { creatureId, direction } = parseCreatureTurn(packet);
      return { stackPos, change: { kind: 'turn', creatureId, direction } };
    }
    if (peek === CREATURE_KNOWN || peek === CREATURE_UNKNOWN) {
      packet.getU16();
      return { stackPos, change: { kind: 'creature', creature: parseCreature(packet, peek === CREATURE_UNKNOWN) } };
    }
    return { stackPos, change: { kind: 'item', item: parseItem(packet) } };
  }

  return { ...createTileStreamReaders(parseCreature), parseCreature, parseTileAdd, parseTileTransform };
}

export const mapReaders = createMapReaders(parseCreature);
export const {
  parseMapDescription, parseTileSlot, parseFloorStream, parseTileReplace, parseTileAdd, parseTileTransform,
} = mapReaders;
