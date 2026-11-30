import { describe, it, expect } from 'vitest';
import { ParseError } from '../lib/parseError';
import { parseOtbm, parseOtbmRegion, OtbmNode, OtbmAttr } from '../lib/otbm';

const NODE_START = 0xfe;
const NODE_END = 0xff;
const ESCAPE_CHAR = 0xfd;

function pushU16(bytes: number[], value: number) {
  bytes.push(value & 0xff, (value >> 8) & 0xff);
}

function pushU32(bytes: number[], value: number) {
  bytes.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff);
}

function escapeBytes(raw: number[]): number[] {
  const escaped: number[] = [];
  for (const b of raw) {
    if (b === NODE_START || b === NODE_END || b === ESCAPE_CHAR) {
      escaped.push(ESCAPE_CHAR, b);
    } else {
      escaped.push(b);
    }
  }
  return escaped;
}

function buildRootData(version = 2, minorVersionItems = 760): number[] {
  const raw: number[] = [];
  raw.push(OtbmNode.RootV1); // node type
  pushU32(raw, version);
  pushU16(raw, 1024); // width
  pushU16(raw, 1024); // height
  pushU32(raw, 3);    // majorVersionItems
  pushU32(raw, minorVersionItems);
  return escapeBytes(raw);
}

function buildTileAreaNode(
  baseX: number,
  baseY: number,
  baseZ: number,
  children: number[],
): number[] {
  const raw: number[] = [];
  raw.push(OtbmNode.TileArea);
  pushU16(raw, baseX);
  pushU16(raw, baseY);
  raw.push(baseZ);
  return [NODE_START, ...escapeBytes(raw), ...children, NODE_END];
}

function buildTileNode(
  xOff: number,
  yOff: number,
  opts?: { flags?: number; groundItemId?: number; childItems?: number[][] },
): number[] {
  const raw: number[] = [];
  raw.push(OtbmNode.Tile);
  raw.push(xOff);
  raw.push(yOff);

  if (opts?.flags !== undefined) {
    raw.push(OtbmAttr.TileFlags);
    pushU32(raw, opts.flags);
  }

  if (opts?.groundItemId !== undefined) {
    raw.push(OtbmAttr.Item);
    pushU16(raw, opts.groundItemId);
  }

  const children: number[] = [];
  if (opts?.childItems) {
    for (const itemBytes of opts.childItems) {
      children.push(NODE_START, ...escapeBytes(itemBytes), NODE_END);
    }
  }

  return [NODE_START, ...escapeBytes(raw), ...children, NODE_END];
}

function buildItemBytes(itemId: number, attrs?: { count?: number; actionId?: number }): number[] {
  const raw: number[] = [];
  raw.push(OtbmNode.Item);
  pushU16(raw, itemId);

  if (attrs?.count !== undefined) {
    raw.push(OtbmAttr.Count);
    raw.push(attrs.count);
  }
  if (attrs?.actionId !== undefined) {
    raw.push(OtbmAttr.ActionId);
    pushU16(raw, attrs.actionId);
  }
  return raw;
}

function buildMapDataNode(children: number[]): number[] {
  const raw: number[] = [];
  raw.push(OtbmNode.MapData);
  return [NODE_START, ...escapeBytes(raw), ...children, NODE_END];
}

function buildOtbm(opts: {
  tileAreas?: number[];
  towns?: number[];
  version?: number;
  minorVersionItems?: number;
}): ArrayBuffer {
  const bytes: number[] = [];

  // 4-byte file identifier
  pushU32(bytes, 0);

  // Root node
  bytes.push(NODE_START);
  bytes.push(...buildRootData(opts.version, opts.minorVersionItems));

  // Map data node with tile areas
  const mapChildren = [...(opts.tileAreas ?? []), ...(opts.towns ?? [])];
  bytes.push(...buildMapDataNode(mapChildren));

  bytes.push(NODE_END); // root end

  return new Uint8Array(bytes).buffer;
}

describe('parseOtbm', () => {
  it('reports a missing root end marker as a parse error', () => {
    expect(() => parseOtbm(buildOtbm({}).slice(0, -1))).toThrow(ParseError);
  });

  it('parses header', () => {
    const otbm = parseOtbm(buildOtbm({}));
    expect(otbm.header.version).toBe(2);
    expect(otbm.header.width).toBe(1024);
    expect(otbm.header.height).toBe(1024);
    expect(otbm.header.minorVersionItems).toBe(760);
  });

  it('parses a tile with ground item', () => {
    const tileArea = buildTileAreaNode(
      100, 200, 7,
      [...buildTileNode(5, 10, { groundItemId: 3050 })],
    );
    const otbm = parseOtbm(buildOtbm({ tileAreas: tileArea }));

    expect(otbm.tiles).toHaveLength(1);
    expect(otbm.tiles[0].position).toEqual({ x: 105, y: 210, z: 7 });
    expect(otbm.tiles[0].items).toHaveLength(1);
    expect(otbm.tiles[0].items[0].id).toBe(3050);
  });

  it('parses tile flags', () => {
    const tileArea = buildTileAreaNode(
      0, 0, 0,
      [...buildTileNode(0, 0, { flags: 0x04, groundItemId: 100 })],
    );
    const otbm = parseOtbm(buildOtbm({ tileAreas: tileArea }));
    expect(otbm.tiles[0].flags).toBe(0x04);
  });

  it('parses child item nodes on a tile', () => {
    const tileArea = buildTileAreaNode(
      50, 50, 7,
      [
        ...buildTileNode(0, 0, {
          groundItemId: 100,
          childItems: [
            buildItemBytes(200),
            buildItemBytes(300, { count: 5 }),
          ],
        }),
      ],
    );
    const otbm = parseOtbm(buildOtbm({ tileAreas: tileArea }));

    expect(otbm.tiles[0].items).toHaveLength(3); // ground + 2 child items
    expect(otbm.tiles[0].items[0].id).toBe(100); // ground
    expect(otbm.tiles[0].items[1].id).toBe(200);
    expect(otbm.tiles[0].items[2].id).toBe(300);
    expect(otbm.tiles[0].items[2].count).toBe(5);
  });

  it('parses multiple tiles in one area', () => {
    const tileArea = buildTileAreaNode(
      0, 0, 0,
      [
        ...buildTileNode(0, 0, { groundItemId: 100 }),
        ...buildTileNode(1, 0, { groundItemId: 101 }),
        ...buildTileNode(0, 1, { groundItemId: 102 }),
      ],
    );
    const otbm = parseOtbm(buildOtbm({ tileAreas: tileArea }));

    expect(otbm.tiles).toHaveLength(3);
    expect(otbm.tiles[0].position).toEqual({ x: 0, y: 0, z: 0 });
    expect(otbm.tiles[1].position).toEqual({ x: 1, y: 0, z: 0 });
    expect(otbm.tiles[2].position).toEqual({ x: 0, y: 1, z: 0 });
  });

  it('parses multiple tile areas', () => {
    const area1 = buildTileAreaNode(0, 0, 0, [...buildTileNode(0, 0, { groundItemId: 100 })]);
    const area2 = buildTileAreaNode(256, 0, 0, [...buildTileNode(0, 0, { groundItemId: 200 })]);

    const otbm = parseOtbm(buildOtbm({ tileAreas: [...area1, ...area2] }));

    expect(otbm.tiles).toHaveLength(2);
    expect(otbm.tiles[0].position.x).toBe(0);
    expect(otbm.tiles[1].position.x).toBe(256);
  });

  it('handles empty map', () => {
    const otbm = parseOtbm(buildOtbm({}));
    expect(otbm.tiles).toHaveLength(0);
    expect(otbm.towns).toHaveLength(0);
  });

  it('parses item with action ID', () => {
    const tileArea = buildTileAreaNode(
      0, 0, 7,
      [
        ...buildTileNode(0, 0, {
          childItems: [buildItemBytes(500, { actionId: 1234 })],
        }),
      ],
    );
    const otbm = parseOtbm(buildOtbm({ tileAreas: tileArea }));
    expect(otbm.tiles[0].items[0].id).toBe(500);
    expect(otbm.tiles[0].items[0].actionId).toBe(1234);
  });
});

describe('parseOtbm version-zero subtype byte', () => {
  // Server ids of item types that carry a count or subtype (stackable,
  // splash, fluid container). Values are arbitrary test ids.
  const SPLASH = 2016;
  const STACK = 3031;
  const PLAIN = 1987;
  const subTypeItemIds = new Set([SPLASH, STACK]);

  function rawItem(id: number, ...rest: number[]): number[] {
    const raw = [OtbmNode.Item];
    pushU16(raw, id);
    return [...raw, ...rest];
  }

  function parseOneTile(version: number, childItems: number[][], inline?: number[], minorVersionItems = 3) {
    const tile = buildTileNode(0, 0, { childItems });
    if (inline) {
      // Insert inline tile-attribute bytes right after the tile header.
      const head = escapeBytes([OtbmNode.Tile, 0, 0]);
      tile.splice(1 + head.length, 0, ...escapeBytes(inline));
    }
    const area = buildTileAreaNode(0, 0, 7, tile);
    return parseOtbm(buildOtbm({ version, minorVersionItems, tileAreas: area }), { subTypeItemIds }).tiles[0].items;
  }

  it('reads Jamera rune charges as one byte before the next tagged attribute', () => {
    expect(parseOneTile(0, [rawItem(2268, 12, 3, 4, 0x34, 0x12)]))
      .toEqual([{ id: 2268, count: 3, actionId: 0x1234 }]);
  });

  it('does not use the Jamera container persistence tag as charges', () => {
    expect(parseOneTile(0, [rawItem(PLAIN, 22, 1, 0, 0, 0)]))
      .toEqual([{ id: PLAIN }]);
  });

  it('reads two-byte charges in version-zero maps saved with the 8.20 item database', () => {
    expect(parseOneTile(0, [rawItem(2268, 22, 0x23, 0x01, 4, 1, 0)], undefined, 10))
      .toEqual([{ id: 2268, count: 291, actionId: 1 }]);
  });

  it('preserves the two-byte charge attribute in later maps', () => {
    expect(parseOneTile(2, [rawItem(2268, 22, 0x23, 0x01, 4, 1, 0)]))
      .toEqual([{ id: 2268, count: 291, actionId: 1 }]);
  });

  it('reads a splash fluid subtype written straight after the id', () => {
    expect(parseOneTile(0, [rawItem(SPLASH, 5)])).toEqual([{ id: SPLASH, count: 5 }]);
  });

  it('reads a stackable count written straight after the id', () => {
    expect(parseOneTile(0, [rawItem(STACK, 37)])).toEqual([{ id: STACK, count: 37 }]);
  });

  it('leaves an ordinary item without a subtype byte and keeps its attributes', () => {
    expect(parseOneTile(0, [rawItem(PLAIN, OtbmAttr.ActionId, 0x39, 0x30)]))
      .toEqual([{ id: PLAIN, actionId: 0x3039 }]);
  });

  it('does not read a subtype byte that equals an attribute tag as an attribute', () => {
    // 4 = ActionId, 15 = Count: both would be misread as tagged attributes.
    expect(parseOneTile(0, [rawItem(STACK, OtbmAttr.ActionId), rawItem(SPLASH, OtbmAttr.Count)]))
      .toEqual([{ id: STACK, count: 4 }, { id: SPLASH, count: 15 }]);
  });

  it('reads tagged attributes after the subtype byte', () => {
    expect(parseOneTile(0, [rawItem(STACK, 9, OtbmAttr.UniqueId, 0x10, 0x00)]))
      .toEqual([{ id: STACK, count: 9, uniqueId: 16 }]);
  });

  it('reads the subtype byte of an inline tile item', () => {
    expect(parseOneTile(0, [], [OtbmAttr.Item, SPLASH & 0xff, SPLASH >> 8, 2, OtbmAttr.Item, PLAIN & 0xff, PLAIN >> 8]))
      .toEqual([{ id: SPLASH, count: 2 }, { id: PLAIN }]);
  });

  it('keeps tagged attributes unchanged for later OTBM versions', () => {
    expect(parseOneTile(1, [rawItem(STACK, OtbmAttr.Count, 7), rawItem(SPLASH)]))
      .toEqual([{ id: STACK, count: 7 }, { id: SPLASH }]);
  });
});

describe('parseOtbmRegion', () => {
  it('keeps tiles inside the radius', () => {
    const tileArea = buildTileAreaNode(
      100, 200, 7,
      [
        ...buildTileNode(5, 5, { groundItemId: 100 }),
        ...buildTileNode(10, 10, { groundItemId: 101 }),
      ],
    );

    const otbm = parseOtbmRegion(buildOtbm({ tileAreas: tileArea }), {
      centerX: 105,
      centerY: 205,
      radius: 5,
    });

    expect(otbm.tiles.map(tile => tile.position)).toEqual([
      { x: 105, y: 205, z: 7 },
      { x: 110, y: 210, z: 7 },
    ]);
  });

  it('drops tiles outside the radius', () => {
    const tileArea = buildTileAreaNode(
      100, 200, 7,
      [
        ...buildTileNode(5, 5, { groundItemId: 100 }),
        ...buildTileNode(50, 5, { groundItemId: 101 }),
      ],
    );

    const otbm = parseOtbmRegion(buildOtbm({ tileAreas: tileArea }), {
      centerX: 105,
      centerY: 205,
      radius: 10,
    });

    expect(otbm.tiles).toHaveLength(1);
    expect(otbm.tiles[0].position).toEqual({ x: 105, y: 205, z: 7 });
  });

  it('skips TileArea nodes outside the region bounds', () => {
    const nearbyArea = buildTileAreaNode(100, 200, 7, [...buildTileNode(0, 0, { groundItemId: 100 })]);
    const farArea = buildTileAreaNode(600, 200, 7, [...buildTileNode(0, 0, { groundItemId: 101 })]);

    const otbm = parseOtbmRegion(buildOtbm({ tileAreas: [...nearbyArea, ...farArea] }), {
      centerX: 110,
      centerY: 210,
      radius: 20,
    });

    expect(otbm.tiles).toHaveLength(1);
    expect(otbm.tiles[0].items[0].id).toBe(100);
  });

  it('filters by z when provided', () => {
    const z7Area = buildTileAreaNode(100, 200, 7, [...buildTileNode(5, 5, { groundItemId: 100 })]);
    const z8Area = buildTileAreaNode(100, 200, 8, [...buildTileNode(5, 5, { groundItemId: 101 })]);

    const otbm = parseOtbmRegion(buildOtbm({ tileAreas: [...z7Area, ...z8Area] }), {
      centerX: 105,
      centerY: 205,
      radius: 10,
      z: 8,
    });

    expect(otbm.tiles).toHaveLength(1);
    expect(otbm.tiles[0].position).toEqual({ x: 105, y: 205, z: 8 });
    expect(otbm.tiles[0].items[0].id).toBe(101);
  });
});
