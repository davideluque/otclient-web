import { skullAt, shieldAt } from './creatureMarkers';
import { parseCreatureTurn } from './creatureParser';
import { InputPacket } from '../common/InputPacket';
import type { MapTile, MapTileItem, MapCreature, MapThing, TileTransform, WorldLight, WirePosition } from '../common/types';
import { itemHasCountByte } from '../common/itemFlags';

/**
 * Skip marker: a single U16 written as `[count, 0xFF]` little-endian.
 * High byte 0xFF identifies it as a marker; low byte is the number of
 * empty tile slots to skip *after* the slot the marker is attached to.
 * Every tile slot — empty or non-empty — ends with one of these.
 */
export const SKIP_MARKER_HIGH = 0xff00;
const SKIP_COUNT_MASK = 0x00ff;

/**
 * Known/unknown creature thing markers (Tibia 7.6). Verified against the
 * server's Protocol76::AddCreature: 0x62 is the KNOWN short form (id
 * only), 0x61 is the UNKNOWN long form (removeKnown id + id + name) —
 * the reverse of what later protocol docs suggest, so don't "fix" this
 * from memory.
 */
export const CREATURE_KNOWN = 0x0062;
export const CREATURE_UNKNOWN = 0x0061;

/** Creature-turn marker inside a 0x6B tile-transform (Tibia 7.6). */
export const TRANSFORM_TURN = 0x0063;

/** 0x6A payload: a creature (0x61/0x62 marker) or an item. */
export function parseTileAdd(packet: InputPacket): { thing: MapThing } {
  const peek = packet.peekU16();
  if (peek === CREATURE_KNOWN || peek === CREATURE_UNKNOWN) {
    packet.getU16(); // consume the known/unknown creature marker
    return { thing: { kind: 'creature', creature: parseCreature(packet, peek === CREATURE_UNKNOWN) } };
  }
  return { thing: { kind: 'item', item: parseItem(packet) } };
}

/** 0x6B payload: stack position, then an item or a 0x63 creature turn. */
export function parseTileTransform(packet: InputPacket): { stackPos: number; change: TileTransform } {
  const stackPos = packet.getU8();
  if (packet.peekU16() === TRANSFORM_TURN) {
    packet.getU16();
    const { creatureId, direction } = parseCreatureTurn(packet);
    return { stackPos, change: { kind: 'turn', creatureId, direction } };
  }
  return { stackPos, change: { kind: 'item', item: parseItem(packet) } };
}


/** 0x82 payload: light level + color bytes. */
export function parseWorldLight(packet: InputPacket): WorldLight {
  return { level: packet.getU8(), color: packet.getU8() };
}

/** The projected map window in Jamera Protocol76::canSee(int, int, int). */
export function isPositionVisible(viewer: WirePosition, position: WirePosition): boolean {
  const offset = viewer.z - position.z;
  if (viewer.z <= 7 ? position.z > 7 : Math.abs(offset) > 2) return false;
  const dx = position.x - viewer.x - offset;
  const dy = position.y - viewer.y - offset;
  return dx >= -8 && dx <= 9 && dy >= -6 && dy <= 7;
}

/** OT 7.6 visible-floor range as a function of the player's z. */
function getVisibleFloors(playerZ: number): number[] {
  if (playerZ > 7) {
    // Underground: z-2 .. z+2 (clamped to [0, 15]), ascending top-of-screen
    // to bottom-of-screen.
    const startZ = Math.max(0, playerZ - 2);
    const endZ = Math.min(15, playerZ + 2);
    const floors: number[] = [];
    for (let z = startZ; z <= endZ; z++) floors.push(z);
    return floors;
  }
  // Above ground: 8 layers from sky down to ground, regardless of player's z.
  return [7, 6, 5, 4, 3, 2, 1, 0];
}

/**
 * Parse the 5-byte position prefix that introduces the initial map
 * description (opcode 0x64) — `U16 x, U16 y, U8 z`. Movement-update map
 * descriptions (opcodes 0x65–0x68) do not carry this prefix.
 */
export function parsePosition(packet: InputPacket): { x: number; y: number; z: number } {
  return packet.getPosition();
}

/** The tile-stream readers, parameterised by the version's creature block. */
export interface TileStreamReaders {
  parseMapDescription(
    packet: InputPacket,
    startX: number, startY: number,
    endX: number, endY: number,
    playerZ: number,
  ): MapTile[];
  parseTileSlot(packet: InputPacket, tile: MapTile): number;
  parseFloorStream(
    packet: InputPacket,
    startX: number, startY: number,
    floors: ReadonlyArray<{ z: number; offset: number }>,
    width: number, height: number,
  ): MapTile[];
  parseTileReplace(packet: InputPacket, pos: WirePosition): MapTile | null;
}

/**
 * Build the tile-stream readers (map description, floor streams, tile
 * slots, whole-tile replace) around one creature-block parser. The skip
 * markers, creature markers and item layout are shared with later
 * versions; only the creature block differs, so 8.x reuses this with its
 * own `parseCreature`.
 */
export function createTileStreamReaders(
  parseCreature: (packet: InputPacket, isNew: boolean) => MapCreature,
): TileStreamReaders {
  /**
   * Parse a map description region for the visible floors around the player.
   *
   * `playerZ` determines which floor stack the server has sent:
   * - z ≤ 7: 8 above-ground layers (z=7 down to z=0)
   * - z >  7: 5 underground layers (z-2 .. z+2)
   *
   * The same single skip counter carries across tiles AND floor boundaries —
   * a long run of empties past the end of one floor continues into the next.
   */
  function parseMapDescription(
    packet: InputPacket,
    startX: number, startY: number,
    endX: number, endY: number,
    playerZ: number,
  ): MapTile[] {
    const tiles: MapTile[] = [];
    const floors = getVisibleFloors(playerZ);
    let skipTiles = 0;

    for (const z of floors) {
      // Each visible floor is sent at a perspective offset: the server
      // reads floor `z` at world (x + n + offset) with offset = playerZ - z
      // (GetMapDescription → GetFloorDescription, offset = z_camera - nz).
      // Reconstructing world coordinates therefore ADDS that same offset —
      // floors above the camera (z < playerZ) sit further SE in world
      // space for the same screen cell. Getting this sign wrong displaces
      // every off-camera floor by 2×(playerZ−z) tiles, which is invisible
      // until a floor change makes one of those floors current ("the stair
      // is 2 right and 2 down of where I appear").
      const dz = playerZ - z;
      for (let nx = startX; nx <= endX; nx++) {
        for (let ny = startY; ny <= endY; ny++) {
          if (skipTiles > 0) {
            skipTiles--;
            continue;
          }
          if (packet.bytesLeft < 2) return tiles;

          skipTiles = parseNextTileSlot(packet, nx + dz, ny + dz, z, tiles);
        }
      }
    }

    return tiles;
  }

  /**
   * Consume one tile slot at (x, y, z): either a skip marker for empty
   * slots, or a full tile (pushed onto `tiles`) with its trailing skip
   * marker. Returns the skip count to carry into the following slots.
   */
  function parseNextTileSlot(
    packet: InputPacket, x: number, y: number, z: number, tiles: MapTile[],
  ): number {
    const peek = packet.peekU16();
    if ((peek & SKIP_MARKER_HIGH) === SKIP_MARKER_HIGH) {
      return packet.getU16() & SKIP_COUNT_MASK;
    }

    const tile: MapTile = { x, y, z, things: [], items: [], creatures: [] };
    const skipTiles = parseTileSlot(packet, tile);
    tiles.push(tile);
    return skipTiles;
  }

  /**
   * Parse the contents (items + creatures) of one non-empty tile slot,
   * stopping at and consuming the trailing skip marker. Returns the skip
   * count that the marker carries.
   */
  function parseTileSlot(packet: InputPacket, tile: MapTile): number {
    while (packet.bytesLeft >= 2) {
      const peek = packet.peekU16();
      if ((peek & SKIP_MARKER_HIGH) === SKIP_MARKER_HIGH) {
        return packet.getU16() & SKIP_COUNT_MASK;
      }

      // Appending to things AND the matching view keeps both in wire
      // order — during a parse nothing is removed, so no resync needed.
      if (peek === CREATURE_KNOWN || peek === CREATURE_UNKNOWN) {
        packet.getU16(); // consume marker
        const creature = parseCreature(packet, peek === CREATURE_UNKNOWN);
        tile.things.push({ kind: 'creature', creature });
        tile.creatures.push(creature);
        continue;
      }

      const item = parseItem(packet);
      tile.things.push({ kind: 'item', item });
      tile.items.push(item);
    }

    return 0;
  }

  /**
   * Parse a floor-change stream: one or more single-floor descriptions
   * written back-to-back with a SHARED skip counter (the server threads
   * one `skip` int through consecutive GetFloorDescription calls and
   * flushes the final marker once). Each floor's window is shifted by its
   * perspective `offset` — tiles land at (startX + offset + col,
   * startY + offset + row, z).
   *
   * Unlike parseMapDescription this cannot rely on running out of bytes:
   * floor-change frames continue with more opcodes (the 0x65/0x66/0x67/
   * 0x68 resync slices), so exactly width×height cells are consumed per
   * floor and not a byte more.
   */
  function parseFloorStream(
    packet: InputPacket,
    startX: number, startY: number,
    floors: ReadonlyArray<{ z: number; offset: number }>,
    width: number, height: number,
  ): MapTile[] {
    const tiles: MapTile[] = [];
    let skipTiles = 0;

    for (const { z, offset } of floors) {
      for (let col = 0; col < width; col++) {
        for (let row = 0; row < height; row++) {
          if (skipTiles > 0) {
            skipTiles--;
            continue;
          }
          skipTiles = parseNextTileSlot(packet, startX + offset + col, startY + offset + row, z, tiles);
        }
      }
    }
    return tiles;
  }

  /** 0x69 payload: a full tile, or null for the 0xFF-high-byte empty marker. */
  function parseTileReplace(packet: InputPacket, pos: WirePosition): MapTile | null {
    if ((packet.peekU16() & SKIP_MARKER_HIGH) === SKIP_MARKER_HIGH) {
      packet.getU16();
      return null;
    }
    const tile: MapTile = { x: pos.x, y: pos.y, z: pos.z, things: [], items: [], creatures: [] };
    parseTileSlot(packet, tile);
    return tile;
  }

  return { parseMapDescription, parseTileSlot, parseFloorStream, parseTileReplace };
}

/**
 * Parse one item off the wire: `U16 clientId` plus a count/subtype byte
 * when the .dat flags this ID as stackable / splash / fluid container —
 * mirroring the server's NetworkMessage::AddItem. Requires
 * setItemWireFlags to have run (jamera does it when the asset bundle's
 * .dat parses); without it, stackables misalign the stream and the
 * resulting overread surfaces as a controlled ParseError.
 */
export function parseItem(packet: InputPacket): MapTileItem {
  const id = packet.getU16();
  if (itemHasCountByte(id)) {
    return { id, count: packet.getU8() };
  }
  return { id };
}

/**
 * Parse one creature block (the payload after a 0x61/0x62 thing marker).
 * `isNew` corresponds to the 0x61 "unknown creature" form, which carries
 * a removeKnown ID and the creature's name.
 */
export function parseCreature(packet: InputPacket, isNew: boolean): MapCreature {
  let id: number;
  let name = '';
  let forgottenId: number | undefined;

  if (isNew) {
    forgottenId = packet.getU32() || undefined;
    id = packet.getU32();
    name = packet.getString();
  } else {
    id = packet.getU32();
  }

  const health = packet.getU8(); // health percent

  const direction = packet.getU8();

  // Outfit. 7.6 sends lookType as a single byte (U16 came in later
  // protocol versions); lookType 0 means "looks like an item" and is
  // followed by the item's U16 client ID instead of the four colors.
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

  // Light
  const lightLevel = packet.getU8();
  const lightColor = packet.getU8();

  // Speed
  const speed = packet.getU16();

  // Skull + party shield (7.6+)
  const skull = skullAt(packet.getU8());
  const shield = shieldAt(packet.getU8());

  return {
    id,
    name,
    ...(forgottenId && { forgottenId }),
    skull,
    shield,
    health,
    direction,
    outfit: { lookType, head, body, legs, feet, ...(lookTypeEx && { lookTypeEx }) },
    lightLevel,
    lightColor,
    speed,
  };
}

const readers76 = createTileStreamReaders(parseCreature);
export const parseMapDescription = readers76.parseMapDescription;
export const parseTileSlot = readers76.parseTileSlot;
export const parseFloorStream = readers76.parseFloorStream;
export const parseTileReplace = readers76.parseTileReplace;
