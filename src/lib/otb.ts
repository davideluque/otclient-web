import { ParseError } from './parseError';
import { BinaryReader } from './BinaryReader';
import { NODE_START, NODE_END, readNodeData, skipNode } from './nodeTree';

// --- Item attribute types ---

/** itemattrib_t of the server's itemloader.h; the numbering is the same for every OTB version. */
export const OtbAttr = {
  ServerID: 0x10,
  ClientID: 0x11,
  Name: 0x12,
  Speed: 0x14,
  SpriteHash: 0x20,
  MinimapColor: 0x21,
  Light2: 0x2a,
  TopOrder: 0x2b,
  WareID: 0x2d,
} as const;

// --- Item flags (bitmask) ---

export const OtbFlags = {
  BlockSolid: 1 << 0,
  BlockProjectile: 1 << 1,
  BlockPathfind: 1 << 2,
  HasHeight: 1 << 3,
  Useable: 1 << 4,
  Pickupable: 1 << 5,
  Moveable: 1 << 6,
  Stackable: 1 << 7,
  FloorChangeDown: 1 << 8,
  FloorChangeNorth: 1 << 9,
  FloorChangeEast: 1 << 10,
  FloorChangeSouth: 1 << 11,
  FloorChangeWest: 1 << 12,
  AlwaysOnTop: 1 << 13,
  Readable: 1 << 14,
  Rotatable: 1 << 15,
  Hangable: 1 << 16,
  HookSouth: 1 << 17,
  HookEast: 1 << 18,
  AnimateAlways: 1 << 19,
  /** Bit 20 is AllowDistRead in every server's itemloader.h; kept under its old name too. */
  LookThrough: 1 << 20,
  AllowDistRead: 1 << 20,
  ForceUse: 1 << 26,
} as const;

// --- Data types ---

export interface OtbVersion {
  version: number;
  majorVersion: number;
  minorVersion: number;
  buildNumber: number;
  csdVersion: string;
}

export interface OtbItem {
  flags: number;
  /** Item node type byte (otserv itemgroup_t): ground 1, container 2, …, door 13. */
  group: number;
  serverId: number;
  clientId: number;
  speed?: number;
  topOrder?: number;
  lightLevel?: number;
  lightColor?: number;
  minimapColor?: number;
  /** Market item id (client id), 8.60-era sets with modern content only. */
  wareId?: number;
  name?: string;
  /** MD5 of the item's first frame; only kept when parseOtb is asked for it. */
  spriteHash?: Uint8Array;
}

export interface OtbParseOptions {
  /** Keep the 16-byte sprite hashes (asset tools only; the client has no use for them). */
  spriteHashes?: boolean;
}

export interface OtbFile {
  version: OtbVersion;
  items: OtbItem[];
  /** Map from server item ID → client item ID (for fast lookups). */
  serverToClient: Map<number, number>;
  /** Map from server item ID → raw OTB flag bitmask. Lets consumers
   *  cheaply check capability bits (BlockSolid, FloorChange*, etc.) by
   *  server ID without scanning the full items array. */
  serverIdToFlags: Map<number, number>;
}

// --- Parsers ---

function parseVersion(bytes: Uint8Array): OtbVersion {
  const reader = new BinaryReader(bytes.buffer as ArrayBuffer);
  if (reader.getU8() !== 0) throw new ParseError('Invalid OTB root node type');

  // Skip 4 bytes (flags = 0 for root)
  reader.skip(4);

  if (reader.getU8() !== 1) throw new ParseError('Missing OTB version attribute');
  const size = reader.getU16();
  // The standard 7.6 header is three uint32 values and a 128-byte CSD.
  // Preserve support for the extra version word this parser previously read.
  const extended = size === 144;
  if (size !== 140 && !extended) throw new ParseError(`Unsupported OTB version attribute size: ${size}`);
  const version = reader.getU32();
  const majorVersion = extended ? reader.getU32() : version;
  const minorVersion = reader.getU32();
  const buildNumber = reader.getU32();

  // CSD version: 128-byte null-terminated string
  const csdBytes = bytes.subarray(reader.position, reader.position + 128);
  reader.skip(128);
  const nullIdx = csdBytes.indexOf(0);
  const csdVersion = new TextDecoder().decode(csdBytes.subarray(0, nullIdx >= 0 ? nullIdx : 128));

  return { version, majorVersion, minorVersion, buildNumber, csdVersion };
}

function parseItem(bytes: Uint8Array, options: OtbParseOptions): OtbItem {
  const reader = new BinaryReader(bytes.buffer as ArrayBuffer);

  // First byte is the node type (otserv itemgroup_t).
  const group = reader.getU8();

  const flags = reader.getU32();

  const item: OtbItem = { flags, group, serverId: 0, clientId: 0 };

  while (reader.position < bytes.length) {
    const attrType = reader.getU8();
    const attrLen = reader.getU16();
    const attrStart = reader.position;

    switch (attrType) {
      case OtbAttr.ServerID:
        item.serverId = reader.getU16();
        break;
      case OtbAttr.ClientID:
        item.clientId = reader.getU16();
        break;
      case OtbAttr.Speed:
        item.speed = reader.getU16();
        break;
      case OtbAttr.TopOrder:
        item.topOrder = reader.getU8();
        break;
      case OtbAttr.Light2:
        item.lightLevel = reader.getU16();
        item.lightColor = reader.getU16();
        break;
      case OtbAttr.MinimapColor:
        item.minimapColor = reader.getU16();
        break;
      case OtbAttr.WareID:
        item.wareId = reader.getU16();
        break;
      case OtbAttr.SpriteHash:
        reader.skip(attrLen);
        if (options.spriteHashes) item.spriteHash = bytes.slice(attrStart, attrStart + attrLen);
        break;
      case OtbAttr.Name: {
        const nameBytes = bytes.subarray(attrStart, attrStart + attrLen);
        item.name = new TextDecoder().decode(nameBytes);
        reader.skip(attrLen);
        break;
      }
      default:
        // Skip unknown attributes
        reader.skip(attrLen);
        break;
    }

    // Ensure we've advanced past this attribute's data
    const consumed = reader.position - attrStart;
    if (consumed > attrLen) throw new ParseError(`Invalid OTB attribute length for type ${attrType}`);
    if (consumed < attrLen) {
      reader.skip(attrLen - consumed);
    }
  }

  return item;
}

export function parseOtb(buffer: ArrayBuffer, options: OtbParseOptions = {}): OtbFile {
  const data = new Uint8Array(buffer);
  let offset = 0;

  // File starts with 4 zero bytes (identifier), then NODE_START
  if (data.length < 5) {
    throw new ParseError('Invalid OTB file: buffer too small');
  }
  offset += 4;

  // Expect NODE_START for root
  if (data[offset] !== NODE_START) {
    throw new ParseError(`Expected NODE_START at offset ${offset}, got 0x${data[offset].toString(16)}`);
  }
  offset++;

  // Read root node data
  const root = readNodeData(data, offset);
  const version = parseVersion(root.bytes);
  offset = root.nextOffset;

  // Parse child item nodes
  const items: OtbItem[] = [];

  while (offset < data.length) {
    const marker = data[offset];

    if (marker === NODE_END) {
      break; // End of root node
    }

    if (marker === NODE_START) {
      offset++; // skip NODE_START
      const node = readNodeData(data, offset);
      offset = node.nextOffset;

      // Skip any children of this item node
      while (offset < data.length && data[offset] === NODE_START) {
        offset++;
        offset = skipNode(data, offset);
      }

      // Expect NODE_END for this item node
      if (offset < data.length && data[offset] === NODE_END) {
        offset++;
      }

      items.push(parseItem(node.bytes, options));
    } else {
      offset++;
    }
  }

  if (data[offset] !== NODE_END) throw new ParseError('Truncated OTB root: missing NODE_END');
  return otbFromItems(items, version);
}

const NO_VERSION: OtbVersion = { version: 0, majorVersion: 0, minorVersion: 0, buildNumber: 0, csdVersion: '' };

/** The lookup maps of an OTB for a list of items. */
export function otbFromItems(items: readonly OtbItem[], version = NO_VERSION): OtbFile {
  const serverToClient = new Map<number, number>();
  const serverIdToFlags = new Map<number, number>();
  for (const { serverId, clientId, flags } of items) {
    if (serverId <= 0) continue;
    if (clientId > 0) serverToClient.set(serverId, clientId);
    serverIdToFlags.set(serverId, flags);
  }
  return { version, items: [...items], serverToClient, serverIdToFlags };
}

const FLOOR_CHANGE_MASK =
  OtbFlags.FloorChangeDown | OtbFlags.FloorChangeNorth | OtbFlags.FloorChangeEast |
  OtbFlags.FloorChangeSouth | OtbFlags.FloorChangeWest;

/**
 * Client ids of every floor-changing item (stairs, ramps, holes,
 * manholes). The .dat has no floor-change flag — only the OTB knows —
 * and these items typically also carry NotWalkable in the .dat, so
 * walkability checks need this set to treat them as valid step targets.
 */
export function floorChangeClientIds(otb: OtbFile): Set<number> {
  const ids = new Set<number>();
  for (const [serverId, flags] of otb.serverIdToFlags) {
    if ((flags & FLOOR_CHANGE_MASK) === 0) continue;
    const clientId = otb.serverToClient.get(serverId);
    if (clientId !== undefined) ids.add(clientId);
  }
  return ids;
}

/** The OTB node-type groups this client cares about (itemloader.h). Only 7.6 files use Door. */
export const OtbGroups = {
  Ground: 1,
  Container: 2,
  Splash: 11,
  Fluid: 12,
  Door: 13,
} as const;

/** Server ids of item types that carry a count or fluid subtype
 *  (stackables, splashes, fluid containers — Jamera's Item::CreateItem). */
export function subTypeServerIds(otb: OtbFile): Set<number> {
  const ids = new Set<number>();
  for (const item of otb.items) {
    if ((item.flags & OtbFlags.Stackable) !== 0 || item.group === OtbGroups.Splash || item.group === OtbGroups.Fluid) {
      ids.add(item.serverId);
    }
  }
  return ids;
}

/** Client ids of items the server expects to receive through UseItem (0x82).
 * This includes containers/corpses, doors, ladders, levers and grates.
 * Doors carry no Useable flag in the 7.6 OTB (the server routes them
 * through actions.xml, so it never needed one) — their node-type group
 * marks them instead. Only BLOCKING doors join the set: closed and
 * locked doors open (or refuse) on use, but using an open door closes
 * it and relocates whatever stands on it — a tap on a walkable doorway
 * must stay a walk target, not slam the door. */
export function useableClientIds(otb: OtbFile): Set<number> {
  const ids = new Set<number>();
  for (const item of otb.items) {
    if (item.clientId <= 0) continue;
    const closedDoor = item.group === OtbGroups.Door && (item.flags & OtbFlags.BlockSolid) !== 0;
    if ((item.flags & OtbFlags.Useable) !== 0 || closedDoor) {
      ids.add(item.clientId);
    }
  }
  return ids;
}

/** Client ids that may be repositioned with ThrowItem (0x78). */
export function moveableClientIds(otb: OtbFile): Set<number> {
  const ids = new Set<number>();
  for (const [serverId, flags] of otb.serverIdToFlags) {
    if ((flags & OtbFlags.Moveable) === 0) continue;
    const clientId = otb.serverToClient.get(serverId);
    if (clientId !== undefined) ids.add(clientId);
  }
  return ids;
}
