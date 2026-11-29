import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameWorld } from '../../lib/GameWorld';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import type { DatFile } from '../../lib/dat';

// #454: every floor's edge strip must land where Jamera reads it. This
// emulates Protocol76::GetMapDescription / GetFloorDescription and the
// floor-change frames (protocol76.cpp) over a sparse map whose item ids
// encode their position, then checks the whole 18×14 window per floor.

beforeAll(() => setItemWireFlags({
  signature: 0, itemCount: 0, creatureCount: 0, effectCount: 0, missileCount: 0,
  items: [], creatures: [], effects: [], missiles: [],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());

// Sparse, so skip runs cross tiles and floor boundaries.
const serverId = (x: number, y: number, z: number): number | undefined =>
  (x * 7 + y * 13 + z * 5) % 4 === 0 ? undefined : 100 + ((x * 31 + y * 17 + z * 3) % 900);

class Server {
  readonly out: OutputPacket;
  constructor(out: OutputPacket) { this.out = out; }
  private floor(x: number, y: number, z: number, w: number, h: number, offset: number, skip: { n: number }): void {
    for (let nx = 0; nx < w; nx++) {
      for (let ny = 0; ny < h; ny++) {
        const id = serverId(x + nx + offset, y + ny + offset, z);
        if (id !== undefined) {
          if (skip.n >= 0) { this.out.addU8(skip.n); this.out.addU8(0xff); }
          skip.n = 0;
          this.out.addU16(id);
        } else if (++skip.n === 0xff) {
          this.out.addU8(0xff); this.out.addU8(0xff); skip.n = -1;
        }
      }
    }
  }
  private flush(skip: { n: number }): void {
    if (skip.n >= 0) { this.out.addU8(skip.n); this.out.addU8(0xff); }
  }
  map(x: number, y: number, z: number, w: number, h: number): void {
    const skip = { n: -1 };
    const [start, end, step] = z > 7 ? [z - 2, Math.min(15, z + 2), 1] : [7, 0, -1];
    for (let nz = start; nz !== end + step; nz += step) this.floor(x, y, nz, w, h, z - nz, skip);
    this.flush(skip);
  }
  floors(x: number, y: number, list: [z: number, offset: number][]): void {
    const skip = { n: -1 };
    for (const [z, offset] of list) this.floor(x, y, z, 18, 14, offset, skip);
    this.flush(skip);
  }
}

type Pos = { x: number; y: number; z: number };

function frame(dispatcher: PacketDispatcher, build: (s: Server) => void): void {
  const out = new OutputPacket();
  build(new Server(out));
  dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
}

function login(p: Pos): { world: GameWorld; dispatcher: PacketDispatcher } {
  const world = new GameWorld(new GameProtocol());
  const dispatcher = new PacketDispatcher();
  world.registerHandlers(dispatcher);
  frame(dispatcher, (s) => {
    s.out.addU8(0x64); s.out.addU16(p.x); s.out.addU16(p.y); s.out.addU8(p.z);
    s.map(p.x - 8, p.y - 6, p.z, 18, 14);
  });
  return { world, dispatcher };
}

/** Protocol76::sendMoveCreature's map part for the player (no teleport). */
function move(dispatcher: PacketDispatcher, from: Pos, to: Pos): void {
  frame(dispatcher, (s) => {
    if (to.z < from.z) {
      s.out.addU8(0xbe);
      if (to.z === 7) s.floors(from.x - 8, from.y - 6, [5, 4, 3, 2, 1, 0].map((z) => [z, 8 - z]));
      else if (to.z > 7) s.floors(from.x - 8, from.y - 6, [[from.z - 3, 3]]);
      s.out.addU8(0x68); s.map(from.x - 8, from.y + 1 - 6, to.z, 1, 14);
      s.out.addU8(0x65); s.map(from.x - 8, from.y - 6, to.z, 18, 1);
    } else if (to.z > from.z) {
      s.out.addU8(0xbf);
      if (to.z === 8) s.floors(from.x - 8, from.y - 6, [[8, -1], [9, -2], [10, -3]]);
      else if (to.z > 8 && to.z < 14) s.floors(from.x - 8, from.y - 6, [[to.z + 2, -3]]);
      s.out.addU8(0x66); s.map(from.x + 9, from.y - 1 - 6, to.z, 1, 14);
      s.out.addU8(0x67); s.map(from.x - 8, from.y + 7, to.z, 18, 1);
    }
    if (from.y > to.y) { s.out.addU8(0x65); s.map(from.x - 8, to.y - 6, to.z, 18, 1); }
    else if (from.y < to.y) { s.out.addU8(0x67); s.map(from.x - 8, to.y + 7, to.z, 18, 1); }
    if (from.x < to.x) { s.out.addU8(0x66); s.map(to.x + 9, to.y - 6, to.z, 1, 14); }
    else if (from.x > to.x) { s.out.addU8(0x68); s.map(to.x - 8, to.y - 6, to.z, 1, 14); }
  });
}

/** Every cell of the 18×14 window, on every floor the server describes. */
function expectWindow(world: GameWorld, p: Pos): void {
  expect({ x: world.playerX, y: world.playerY, z: world.playerZ }).toEqual(p);
  const floors = p.z > 7 ? [p.z - 2, p.z - 1, p.z, p.z + 1, p.z + 2] : [7, 6, 5, 4, 3, 2, 1, 0];
  const wrong: string[] = [];
  for (const z of floors) {
    for (let dx = -8; dx <= 9; dx++) {
      for (let dy = -6; dy <= 7; dy++) {
        const x = p.x + dx + p.z - z;
        const y = p.y + dy + p.z - z;
        const want = serverId(x, y, z);
        const got = world.getTile(x, y, z)?.items[0]?.id;
        if (got !== want) wrong.push(`z${z} d(${dx},${dy}) want ${want} got ${got}`);
      }
    }
  }
  expect(wrong).toEqual([]);
}

const walk = (p: Pos, dx: number, dy: number, dz = 0): Pos => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz });

describe('edge slices fill every floor at the server offsets', () => {
  for (const start of [{ x: 200, y: 300, z: 5 }, { x: 200, y: 300, z: 7 }, { x: 200, y: 300, z: 10 }]) {
    it(`walking N/E/S/W and diagonally from z${start.z}`, () => {
      const { world, dispatcher } = login(start);
      let p = start;
      for (const [dx, dy] of [[-1, 0], [-1, 0], [0, -1], [1, 0], [0, 1], [0, 1], [1, -1], [-1, 1], [1, 1], [-1, -1]]) {
        const next = walk(p, dx, dy);
        move(dispatcher, p, next);
        p = next;
        expectWindow(world, p);
      }
    });
  }

  for (const [name, from, dx, dy, dz] of [
    ['surfacing 8 → 7', { x: 200, y: 300, z: 8 }, 0, -1, -1],
    ['going underground 7 → 8', { x: 200, y: 300, z: 7 }, 0, 1, 1],
    ['above ground 6 → 5', { x: 200, y: 300, z: 6 }, 1, 0, -1],
    ['above ground 5 → 6', { x: 200, y: 300, z: 5 }, -1, 0, 1],
    ['underground 10 → 9', { x: 200, y: 300, z: 10 }, 0, 0, -1],
    ['underground 9 → 10', { x: 200, y: 300, z: 9 }, 1, 1, 1],
  ] as const) {
    it(`a floor change (${name}) and the walk after it`, () => {
      const { world, dispatcher } = login(from);
      const to = walk(from, dx, dy, dz);
      move(dispatcher, from, to);
      expectWindow(world, to);
      const after = walk(to, -1, 0);
      move(dispatcher, to, after);
      expectWindow(world, after);
    });
  }
});
