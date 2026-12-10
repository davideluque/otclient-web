/**
 * The mock OT world shared by every protocol mode of proxy/mockOtServer.ts:
 * frame writer, spawn, creatures and the grass map description. Only the
 * creature block differs between protocol versions, so it is injected.
 */

/** Ground item the map is paved with. 102 = 7.6 grass (plain, non-stackable). */
export const GROUND_ID = parseInt(process.env['MOCK_GROUND_ID'] ?? '102', 10);

export const PLAYER_SPEED = 220;
export const groundAt = (x: number, strip: boolean) => strip && x % 2 === 0 ? 101 : GROUND_ID;
export const directions = {
  north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0],
  northeast: [1, -1], southeast: [1, 1], southwest: [-1, 1], northwest: [-1, -1],
} as const;

/** Client move opcodes 0x65–0x68 and diagonals 0x6A–0x6D (protocol76.cpp parsePacket). */
export const moveOpcodes = {
  0x65: 'north', 0x66: 'east', 0x67: 'south', 0x68: 'west',
  0x6a: 'northeast', 0x6b: 'southeast', 0x6c: 'southwest', 0x6d: 'northwest',
} as const;

/**
 * The map slices a self step sends (Protocol76::sendMoveCreature): the
 * north/south row at the old x first, then the east/west column at the
 * new y. A diagonal sends both in one frame.
 */
export function writeStepSlices(w: FrameWriter, oldX: number, newX: number, dx: number, dy: number,
  writeSlice: (w: FrameWriter, width: number, height: number, left: number) => void): void {
  if (dy) {
    w.u8(dy < 0 ? 0x65 : 0x67);
    writeSlice(w, 18, 1, oldX - 8);
  }
  if (dx) {
    w.u8(dx > 0 ? 0x66 : 0x68);
    writeSlice(w, 1, 14, dx > 0 ? newX + 9 : newX - 8);
  }
}

export const PLAYER_ID = 0x10000001;
export const SPAWN = { x: 100, y: 100, z: 7 };

export class FrameWriter {
  private bytes: number[] = [];

  u8(v: number): this { this.bytes.push(v & 0xff); return this; }
  u16(v: number): this { this.bytes.push(v & 0xff, (v >> 8) & 0xff); return this; }
  u32(v: number): this {
    this.bytes.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
    return this;
  }
  str(s: string): this {
    this.u16(s.length);
    for (const ch of s) this.bytes.push(ch.charCodeAt(0) & 0xff);
    return this;
  }
  pos(x: number, y: number, z: number): this { return this.u16(x).u16(y).u8(z); }

  /** The bytes written so far, without a length prefix. */
  payload(): Buffer {
    return Buffer.from(this.bytes);
  }

  /** Length-prefixed frame, ready for the TCP socket. */
  frame(): Buffer {
    const len = this.bytes.length;
    return Buffer.from([len & 0xff, (len >> 8) & 0xff, ...this.bytes]);
  }
}

export const stress = process.env.TV_STRESS === '1';
// Thirty independent north/south lanes in the initial 18 × 14 view.
// Keep the centre column clear for the player and the normal targeting fixtures.
export const lanes = Array.from({length:30}, (_,i) => ({
  col: 2 + (i % 6) * 2 + (i % 6 >= 3 ? 1 : 0),
  row: 1 + Math.floor(i / 6) * 2,
  id: 0x40000100 + i,
}));

/** Writes one creature block, its 0x61 marker included. */
export type CreatureWriter = (w: FrameWriter, id: number, name: string) => void;

/** Protocol76 creature block: U8 lookType, four colours, no addons or mount. */
export const writeCreature76: CreatureWriter = (w, id, name) => {
  w.u16(0x61);
  w.u32(0); // removeKnown
  w.u32(id);
  w.str(name);
  w.u8(100); // health %
  w.u8(2);   // direction: south
  w.u8(128); // lookType (citizen)
  w.u8(78).u8(69).u8(58).u8(95); // colors — the server schema's new-character defaults
  w.u8(0).u8(0); // light
  w.u16(PLAYER_SPEED); // speed
  w.u8(0).u8(0); // skull, shield
};

/**
 * Emit a rectangular map description: grass on floor 7 inside the area,
 * every other visible floor empty — using the same shared-skip-marker
 * encoding as GetMapDescription (markers cover 1 + count cells).
 */
export function writeMapArea(
  w: FrameWriter, width: number, height: number, playerZ: number, left: number, strip: boolean,
  writeCreature: CreatureWriter = writeCreature76,
): void {
  const floors = playerZ <= 7 ? [7, 6, 5, 4, 3, 2, 1, 0] : [playerZ - 2, playerZ - 1, playerZ, playerZ + 1, playerZ + 2];
  const occlusionScene = process.env.MOCK_OCCLUSION_FIXTURE === '1' && width === 18 && height === 14;
  for (const z of floors) {
    if (z === playerZ) {
      // Grass tiles: ground item, then a zero-skip slot terminator each.
      // The player creature goes on the tile matching the SelfAppear
      // position — only in the INITIAL full-map description. Cells run
      // column-major (x outer, y inner, like GetMapDescription), so the
      // window starting at (x-8, y-6) puts the player at column 8 row 6
      // = cell 8*height + 6. Movement row/column slices must not repeat
      // the creature or every step would duplicate the player.
      const isFullMap = width === 18 && height === 14;
      const playerCell = 8 * height + 6;
      const neighbours = new Map<number, [number, string]>([
        [playerCell, [PLAYER_ID, 'Trinity']],
        [playerCell - 1, [0x10000002, 'Other player']],
        [playerCell + 2, [0x40000001, 'Rat']],
        [playerCell + 4, [0x40000002, 'Wolf']],
      ]);
      if (stress && isFullMap) for (const lane of lanes) {
        neighbours.set(lane.col * height + lane.row, [lane.id, 'Training rat']);
      }
      for (let i = 0; i < width * height; i++) {
        w.u16(groundAt(left + Math.floor(i / height), strip));
        if (occlusionScene && i === playerCell + height + 2) w.u16(103); // tall object east of rat
        if (occlusionScene && i === playerCell + 4) w.u16(104); // always-on-top on wolf
        const creature = isFullMap && (z === SPAWN.z || i === playerCell) ? neighbours.get(i) : undefined;
        // The player stands on the first tile (known-creature form not
        // needed — 0x61 introduces it with name + outfit).
        if (creature) writeCreature(w, creature[0], creature[1]);
        w.u8(0x00).u8(0xff);
      }
    } else {
      // Whole floor empty.
      let cells = width * height;
      if (occlusionScene && z === playerZ - 1) {
        const roofCell = 11 * height + 4;
        w.u8(roofCell - 1).u8(0xff);
        w.u16(105).u8(0).u8(0xff);
        cells -= roofCell + 1;
      }
      while (cells > 0) {
        const chunk = Math.min(cells, 256);
        w.u8(chunk - 1).u8(0xff);
        cells -= chunk;
      }
    }
  }
}
