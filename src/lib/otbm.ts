import { ParseError } from './parseError';
import { BinaryReader } from './BinaryReader';
import { NODE_START, NODE_END, readNodeData, skipNode } from './nodeTree';

// --- Node types ---

export const OtbmNode = {
  RootV1: 0x00,
  MapData: 0x02,
  TileArea: 0x04,
  Tile: 0x05,
  Item: 0x06,
  Towns: 0x0c,
  Town: 0x0d,
  HouseTile: 0x0e,
} as const;

// --- Tile/Item attributes ---

export const OtbmAttr = {
  Description: 0x01,
  TileFlags: 0x03,
  ActionId: 0x04,
  UniqueId: 0x05,
  Text: 0x06,
  TeleDest: 0x08,
  Item: 0x09,
  Count: 0x0f,
  RuneCharges: 0x0c,
  Charges: 0x16,
} as const;

// --- Data types ---

export interface Position {
  x: number;
  y: number;
  z: number;
}

export interface OtbmItem {
  id: number;
  count?: number;
  actionId?: number;
  uniqueId?: number;
  text?: string;
  teleDest?: Position;
}

export interface OtbmTile {
  position: Position;
  flags: number;
  items: OtbmItem[];
}

export interface OtbmTown {
  id: number;
  name: string;
  templePosition: Position;
}

export interface OtbmHeader {
  version: number;
  width: number;
  height: number;
  majorVersionItems: number;
  minorVersionItems: number;
}

export interface OtbmFile {
  header: OtbmHeader;
  tiles: OtbmTile[];
  towns: OtbmTown[];
}

export interface OtbmParseOptions {
  /** Server ids of item types with a count or subtype (stackable, splash,
   *  fluid container). Version-0 maps write that byte straight after the
   *  item id, untagged; without this set it cannot be told apart. */
  subTypeItemIds?: ReadonlySet<number>;
  /** Gets every tile, and then the result holds none: a big map would not fit into memory. */
  onTile?: (tile: OtbmTile) => void;
}

export interface OtbmRegion {
  centerX: number;
  centerY: number;
  radius: number;
  z?: number;
}

// --- Internal helpers ---

function makeReader(bytes: Uint8Array): BinaryReader {
  // readNodeData already returns a fresh Uint8Array with byteOffset=0, no need to slice
  return new BinaryReader(bytes.buffer as ArrayBuffer);
}

/**
 * Parse item attributes from a BinaryReader at the current position.
 * Reads attributes until the reader is exhausted.
 */
function parseItemAttrs(reader: BinaryReader, item: OtbmItem, legacyContainerTag: boolean): void {
  while (reader.position < reader.length) {
    const attrType = reader.getU8();

    switch (attrType) {
      case OtbmAttr.RuneCharges:
      case OtbmAttr.Count:
        item.count = reader.getU8();
        break;
      case OtbmAttr.Charges:
        // In Jamera this tag begins IOMapSerialize container contents, outside the OTBM attribute stream.
        if (legacyContainerTag) return;
        item.count = reader.getU16();
        break;
      case OtbmAttr.ActionId:
        item.actionId = reader.getU16();
        break;
      case OtbmAttr.UniqueId:
        item.uniqueId = reader.getU16();
        break;
      case OtbmAttr.Text: {
        item.text = reader.getString();
        break;
      }
      case OtbmAttr.TeleDest:
        item.teleDest = { x: reader.getU16(), y: reader.getU16(), z: reader.getU8() };
        break;
      default:
        // Unknown attribute — can't determine length, stop parsing
        return;
    }
  }
}

// --- Main parser ---

/**
 * Walk the raw OTBM byte stream, extracting tiles and items.
 * Uses a state-machine approach over the escape-encoded node tree.
 */
export function parseOtbm(buffer: ArrayBuffer, opts: OtbmParseOptions = {}): OtbmFile {
  return parseOtbmInternal(buffer, opts);
}

export function parseOtbmRegion(buffer: ArrayBuffer, region: OtbmRegion, opts: OtbmParseOptions = {}): OtbmFile {
  return parseOtbmInternal(buffer, opts, region);
}

function parseOtbmInternal(buffer: ArrayBuffer, opts: OtbmParseOptions, region?: OtbmRegion): OtbmFile {
  const data = new Uint8Array(buffer);
  let offset = 0;

  // Skip 4-byte file identifier
  if (data.length < 5) {
    throw new ParseError('Invalid OTBM file: buffer too small');
  }
  offset += 4;

  // Root NODE_START
  if (data[offset] !== NODE_START) {
    throw new ParseError(`Expected NODE_START at offset ${offset}`);
  }
  offset++;

  // Read root node data
  const root = readNodeData(data, offset);
  offset = root.nextOffset;

  if (root.bytes.length === 0 || root.bytes[0] !== OtbmNode.RootV1) {
    throw new ParseError('Invalid OTBM file: expected RootV1 node');
  }

  const rootReader = makeReader(root.bytes);
  rootReader.skip(1); // node type byte

  const header: OtbmHeader = {
    version: rootReader.getU32(),
    width: rootReader.getU16(),
    height: rootReader.getU16(),
    majorVersionItems: rootReader.getU32(),
    minorVersionItems: rootReader.getU32(),
  };

  if (header.width === 0 || header.height === 0) throw new ParseError('Invalid OTBM map dimensions');

  // Version-0 writers (Jamera's Item::CreateItem) put the count/subtype
  // byte right after the id for stackables, splashes and fluid containers.
  // OTB minor id 10 is the 8.20 item database. RME writes two-byte charges
  // from that database onward, even when saving version-zero maps.
  const legacyContainerTag = header.version === 0 && header.minorVersionItems < 10;
  const subTypeIds = header.version === 0 ? opts.subTypeItemIds : undefined;
  function readItem(r: BinaryReader): OtbmItem {
    const item: OtbmItem = { id: r.getU16() };
    if (subTypeIds?.has(item.id)) item.count = r.getU8();
    return item;
  }

  const tiles: OtbmTile[] = [];
  const towns: OtbmTown[] = [];
  let areaBaseX = 0;
  let areaBaseY = 0;
  let areaBaseZ = 0;

  const MAX_DEPTH = 32;

  // Recursive node walker
  function walkNodes(depth: number): void {
    if (depth > MAX_DEPTH) throw new ParseError(`OTBM nesting exceeds ${MAX_DEPTH} levels`);
    while (offset < data.length) {
      const marker = data[offset];

      if (marker === NODE_END) {
        offset++;
        return;
      }

      if (marker !== NODE_START) {
        offset++;
        continue;
      }

      offset++; // consume NODE_START
      const node = readNodeData(data, offset);
      offset = node.nextOffset;

      if (node.bytes.length === 0) {
        // Empty node, skip children
        walkNodes(depth + 1);
        continue;
      }

      const nodeType = node.bytes[0];

      switch (nodeType) {
        case OtbmNode.MapData:
          // Container node — recurse into children
          walkNodes(depth + 1);
          break;

        case OtbmNode.TileArea: {
          const r = makeReader(node.bytes);
          r.skip(1); // node type
          areaBaseX = r.getU16();
          areaBaseY = r.getU16();
          areaBaseZ = r.getU8();
          if (region && !tileAreaIntersectsRegion(areaBaseX, areaBaseY, areaBaseZ, region)) {
            offset = skipNode(data, offset);
            break;
          }
          // Recurse into tile children
          walkNodes(depth + 1);
          break;
        }

        case OtbmNode.Tile:
        case OtbmNode.HouseTile: {
          const r = makeReader(node.bytes);
          r.skip(1); // node type
          const xOff = r.getU8();
          const yOff = r.getU8();

          const tile: OtbmTile = {
            position: { x: areaBaseX + xOff, y: areaBaseY + yOff, z: areaBaseZ },
            flags: 0,
            items: [],
          };

          if (nodeType === OtbmNode.HouseTile) {
            r.skip(4); // house_id
          }

          if (region && !tileInRegion(tile, region)) {
            offset = skipNode(data, offset);
            break;
          }

          // Read tile attributes
          while (r.position < r.length) {
            const attrType = r.getU8();
            if (attrType === OtbmAttr.TileFlags) {
              tile.flags = r.getU32();
            } else if (attrType === OtbmAttr.Item) {
              tile.items.push(readItem(r));
            } else if (attrType === OtbmAttr.Description) {
              r.getString(); // skip description string
            } else {
              break; // Unknown attr, stop
            }
          }

          // Parse child item nodes
          walkTileItems(tile, depth);
          if (opts.onTile) opts.onTile(tile); else tiles.push(tile);
          break;
        }

        case OtbmNode.Towns:
          walkNodes(depth + 1);
          break;

        case OtbmNode.Town: {
          const r = makeReader(node.bytes);
          r.skip(1); // node type
          const id = r.getU32();
          const name = r.getString();
          const templePosition: Position = { x: r.getU16(), y: r.getU16(), z: r.getU8() };
          towns.push({ id, name, templePosition });
          // Skip any children
          walkNodes(depth + 1);
          break;
        }

        default:
          // Skip unknown node types and their children
          walkNodes(depth + 1);
          break;
      }
    }
    throw new ParseError('Truncated OTBM node: missing NODE_END');
  }

  function walkTileItems(tile: OtbmTile, depth: number): void {
    while (offset < data.length) {
      const marker = data[offset];

      if (marker === NODE_END) {
        offset++;
        return;
      }

      if (marker !== NODE_START) {
        offset++;
        continue;
      }

      offset++; // consume NODE_START
      const node = readNodeData(data, offset);
      offset = node.nextOffset;

      if (node.bytes.length > 0 && node.bytes[0] === OtbmNode.Item) {
        const r = makeReader(node.bytes);
        r.skip(1); // node type
        const item = readItem(r);
        parseItemAttrs(r, item, legacyContainerTag);
        tile.items.push(item);
      }

      // Skip any nested children (container items)
      walkNodes(depth + 1);
    }
    throw new ParseError('Truncated OTBM tile: missing NODE_END');
  }

  // Walk root's children
  walkNodes(0);

  return { header, tiles, towns };
}

function tileAreaIntersectsRegion(baseX: number, baseY: number, z: number, region: OtbmRegion): boolean {
  if (region.z !== undefined && z !== region.z) return false;

  const minX = region.centerX - region.radius;
  const maxX = region.centerX + region.radius;
  const minY = region.centerY - region.radius;
  const maxY = region.centerY + region.radius;

  return baseX <= maxX && baseX + 255 >= minX && baseY <= maxY && baseY + 255 >= minY;
}

function tileInRegion(tile: OtbmTile, region: OtbmRegion): boolean {
  if (region.z !== undefined && tile.position.z !== region.z) return false;

  return (
    tile.position.x >= region.centerX - region.radius
    && tile.position.x <= region.centerX + region.radius
    && tile.position.y >= region.centerY - region.radius
    && tile.position.y <= region.centerY + region.radius
  );
}
