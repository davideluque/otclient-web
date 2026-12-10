import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { parseMapDescription, parsePosition } from '../../lib/net/7.6/mapParser';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import type { DatFile } from '../../lib/dat';

// Item parsing requires the .dat-derived wire flags (which IDs carry a
// count byte). These fixtures use plain items only, so an empty dat is
// the honest setup.
beforeAll(() => setItemWireFlags({
  signature: 0, itemCount: 0, creatureCount: 0, effectCount: 0, missileCount: 0,
  items: [], creatures: [], effects: [], missiles: [],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());

/**
 * Helper: write a canonical 7.6 tile-slot terminator — a single U16 with
 * high byte 0xFF and low byte = number of subsequent empty tiles to skip.
 */
function pushSkipMarker(out: OutputPacket, skipCount: number) {
  out.addU8(skipCount & 0xff);
  out.addU8(0xff);
}

/** Helper: build a deterministic non-empty tile slot containing one item. */
function pushItemTile(out: OutputPacket, itemId: number, skipAfter = 0) {
  out.addU16(itemId);
  pushSkipMarker(out, skipAfter);
}

/** Helper: fill an entire 8-floor area (1×1×8) with skip markers. */
function fillEmptyFloors(out: OutputPacket, floorCount: number) {
  // Each floor is one tile (the area is 1×1), so each floor needs its own
  // skip marker (count=0). The skip counter does NOT carry across separate
  // empty-slot markers — it only carries within a marker's count value.
  for (let i = 0; i < floorCount; i++) pushSkipMarker(out, 0);
}

describe('parsePosition', () => {
  it('reads the 5-byte position prefix', () => {
    const out = new OutputPacket();
    out.addU16(32060);
    out.addU16(32192);
    out.addU8(7);

    const pos = parsePosition(new InputPacket(out.toArrayBuffer()));
    expect(pos).toEqual({ x: 32060, y: 32192, z: 7 });
  });
});

describe('parseMapDescription', () => {
  it('parses a single tile with one item (1×1 area, player at z=7)', () => {
    const out = new OutputPacket();
    pushItemTile(out, 100);
    // Fill the remaining 7 floors (above-ground player sees 8 floors total).
    fillEmptyFloors(out, 7);

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      10, 10, 10, 10, 7,
    );

    // Only the first floor (z=7) had an item.
    expect(tiles).toHaveLength(1);
    expect(tiles[0].x).toBe(10);
    expect(tiles[0].y).toBe(10);
    expect(tiles[0].z).toBe(7);
    expect(tiles[0].items).toHaveLength(1);
    expect(tiles[0].items[0].id).toBe(100);
  });

  it('parses multiple items on a tile', () => {
    const out = new OutputPacket();
    out.addU16(100); // ground
    out.addU16(200); // item on top
    out.addU16(300); // another item
    pushSkipMarker(out, 0); // close the slot
    fillEmptyFloors(out, 7); // remaining floors

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      5, 5, 5, 5, 7,
    );

    expect(tiles[0].items).toHaveLength(3);
    expect(tiles[0].items.map(i => i.id)).toEqual([100, 200, 300]);
  });

  it('skip count from a non-empty slot skips the next N tiles within a floor', () => {
    // 4 tile slots (1 row × 4 cols), all on the same floor (z=7).
    // Tile 0: 1 item, skip-marker carries skipAfter=2 (skip slots 1 and 2).
    // Tile 3: 1 item, skip-marker close.
    // Then 7 more floors are empty.
    const out = new OutputPacket();
    pushItemTile(out, 100, /* skipAfter */ 2);
    pushItemTile(out, 200, /* skipAfter */ 0);
    fillEmptyFloors(out, 7);

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      0, 0, 3, 0, 7,
    );

    expect(tiles).toHaveLength(2);
    expect(tiles[0].x).toBe(0);
    expect(tiles[0].items[0].id).toBe(100);
    expect(tiles[1].x).toBe(3);
    expect(tiles[1].items[0].id).toBe(200);
  });

  it('parses an unknown creature on a tile', () => {
    const out = new OutputPacket();
    out.addU16(100); // ground item

    // Unknown creature marker + creature data (7.6: 0x61 is the long
    // unknown form, 0x62 the known short form — per the server source)
    out.addU16(0x0061);
    out.addU32(0);       // removeKnown
    out.addU32(12345);   // creature ID
    out.addString('Player1');
    out.addU8(100);      // health
    out.addU8(2);        // direction
    out.addU8(128);      // lookType — a single byte in 7.6
    out.addU8(10); out.addU8(20); out.addU8(30); out.addU8(40); // outfit colors
    out.addU8(0); out.addU8(0); // light level + color
    out.addU16(220);     // speed
    out.addU8(0); out.addU8(0); // skull + shield

    pushSkipMarker(out, 0);
    fillEmptyFloors(out, 7);

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      10, 10, 10, 10, 7,
    );

    expect(tiles).toHaveLength(1);
    expect(tiles[0].creatures).toHaveLength(1);
    const creature = tiles[0].creatures[0];
    expect(creature.id).toBe(12345);
    expect(creature.name).toBe('Player1');
    expect(creature.health).toBe(100);
    expect(creature.direction).toBe(2);
    expect(creature.outfit.lookType).toBe(128);
    expect(creature.speed).toBe(220);
  });

  it('keeps the item id of a creature that looks like an item (lookType 0)', () => {
    const out = new OutputPacket();
    out.addU16(100); // ground item
    out.addU16(0x0061);
    out.addU32(0);
    out.addU32(777);
    out.addString('Chest');
    out.addU8(100);      // health
    out.addU8(2);        // direction
    out.addU8(0);        // lookType 0 = looks like an item...
    out.addU16(1234);    // ...followed by its item client id
    out.addU8(0); out.addU8(0); // light
    out.addU16(100);     // speed
    out.addU8(0); out.addU8(0); // skull + shield
    pushSkipMarker(out, 0);
    fillEmptyFloors(out, 7);

    const tiles = parseMapDescription(new InputPacket(out.toArrayBuffer()), 10, 10, 10, 10, 7);
    expect(tiles[0].creatures[0].outfit).toMatchObject({ lookType: 0, lookTypeEx: 1234 });
  });

  it('handles a single skip marker spanning multiple empty tiles within a floor', () => {
    // 4 tiles on z=7, all empty. One skip marker with count=3 covers the
    // current slot + 3 more. Then 7 empty floors.
    const out = new OutputPacket();
    pushSkipMarker(out, 3); // 1 + 3 = 4 tiles skipped on z=7
    fillEmptyFloors(out, 7);

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      0, 0, 1, 1, 7,
    );

    expect(tiles).toHaveLength(0);
  });

  it('iterates 8 floors descending for above-ground players (z=7..0)', () => {
    // 1×1 area, 8 floors. Put a distinct item ID on each floor so we can
    // verify both that all 8 were parsed AND that they came out in the
    // expected descending order.
    const out = new OutputPacket();
    for (let i = 0; i < 8; i++) pushItemTile(out, 1000 + i);

    // Use a large player position so the perspective offset doesn't push
    // sky-floor tiles to negative world coordinates.
    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      100, 100, 100, 100, 7,
    );

    expect(tiles).toHaveLength(8);
    expect(tiles.map(t => t.z)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
    expect(tiles.map(t => t.items[0].id)).toEqual([1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007]);
    // Floor perspective offset, per the server's GetMapDescription:
    // floor z is read at world (x + n + offset) with offset = playerZ - z,
    // so the same screen cell maps to world (100 + (7 - z), 100 + (7 - z))
    // — floors above the camera sit further SE in world space. (The old
    // expectation had the sign flipped, which displaced every off-camera
    // floor by 2×(playerZ−z) tiles — the 'stairs put me in the wrong
    // place' bug.)
    expect(tiles.map(t => ({ x: t.x, y: t.y, z: t.z }))).toEqual([
      { x: 100, y: 100, z: 7 },
      { x: 101, y: 101, z: 6 },
      { x: 102, y: 102, z: 5 },
      { x: 103, y: 103, z: 4 },
      { x: 104, y: 104, z: 3 },
      { x: 105, y: 105, z: 2 },
      { x: 106, y: 106, z: 1 },
      { x: 107, y: 107, z: 0 },
    ]);
  });

  it('iterates 5 floors ascending for underground players (z-2..z+2)', () => {
    // Player at z=10 → server sends floors z=8, 9, 10, 11, 12.
    const out = new OutputPacket();
    for (let i = 0; i < 5; i++) pushItemTile(out, 2000 + i);

    const tiles = parseMapDescription(
      new InputPacket(out.toArrayBuffer()),
      100, 100, 100, 100, 10,
    );

    expect(tiles).toHaveLength(5);
    expect(tiles.map(t => t.z)).toEqual([8, 9, 10, 11, 12]);
    // Underground perspective offset: offset = playerZ - z, so floors
    // ABOVE the player (z < 10) sit SE (+) and floors below sit NW (−)
    // in world space for the same screen cell — matching the server's
    // GetFloorDescription read coordinates.
    expect(tiles.map(t => ({ x: t.x, y: t.y, z: t.z }))).toEqual([
      { x: 102, y: 102, z: 8 },
      { x: 101, y: 101, z: 9 },
      { x: 100, y: 100, z: 10 },
      { x: 99,  y: 99,  z: 11 },
      { x: 98,  y: 98,  z: 12 },
    ]);
  });
});
