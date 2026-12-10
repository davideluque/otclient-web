/**
 * Shared fixtures for the 8.6 protocol tests. Byte fixtures are written
 * field by field the way TFS 1.8 Downgrade 8.60 (~/tfs860/src) writes them;
 * each test cites the writer it mirrors.
 */
import { DatAttr, ThingCategory, type DatFile } from '../../lib/dat';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { modPow, bigIntToBytes, bytesToBigInt } from '../../lib/net/common/rsa';

/** Client ids with a count byte on the wire (stackable / fluid container). */
export const GOLD = 3031;
export const VIAL = 2006;
/** Plain items: ground and a wall. */
export const GRASS = 4526;
export const WALL = 1026;

export function makeDat(): DatFile {
  const frameGroup = {
    width: 1, height: 1, exactSize: 32, layers: 1,
    numPatternX: 1, numPatternY: 1, numPatternZ: 1,
    animationPhases: 1, spriteIds: [1],
  };
  const item = (id: number, attrs: Array<[DatAttr, unknown]>) =>
    ({ id, category: ThingCategory.Item, attrs: new Map(attrs), frameGroup });
  return {
    signature: 0,
    itemCount: GRASS,
    creatureCount: 0,
    effectCount: 0,
    missileCount: 0,
    items: [
      item(GOLD, [[DatAttr.Stackable, true]]),
      item(VIAL, [[DatAttr.FluidContainer, true]]),
      item(GRASS, [[DatAttr.Ground, 100]]),
      item(WALL, []),
    ],
    creatures: [],
    effects: [],
    missiles: [],
  } as unknown as DatFile;
}

/** Build a packet payload with `write` and wrap it for reading. */
export function packet(write: (out: OutputPacket) => void): InputPacket {
  const out = new OutputPacket();
  write(out);
  return new InputPacket(out.toArrayBuffer());
}

export function bytes(write: (out: OutputPacket) => void): Uint8Array {
  const out = new OutputPacket();
  write(out);
  return out.toUint8Array();
}

export function addPos(out: OutputPacket, x: number, y: number, z: number): void {
  out.addPosition(x, y, z);
}

/**
 * AddOutfit (protocolgame.cpp:7256-7273) for a visible creature:
 * U16 lookType, U8 head, body, legs, feet, addons, U16 mount.
 */
export function addOutfit(out: OutputPacket, o: { lookType: number; head?: number; body?: number; legs?: number; feet?: number; addons?: number; mount?: number; lookTypeEx?: number }): void {
  out.addU16(o.lookType);
  if (o.lookType !== 0) {
    out.addU8(o.head ?? 0); out.addU8(o.body ?? 0); out.addU8(o.legs ?? 0); out.addU8(o.feet ?? 0);
    out.addU8(o.addons ?? 0);
  } else {
    out.addU16(o.lookTypeEx ?? 0);
  }
  out.addU16(o.mount ?? 0);
}

/**
 * AddCreature (protocolgame.cpp:7035-7146), plain client. `known` writes the
 * 0x62 form; otherwise 0x61 with removeId + name, and the emblem byte.
 */
export function addCreature(out: OutputPacket, c: {
  known?: boolean; removeId?: number; id: number; name?: string;
  health?: number; direction?: number; outfit?: Parameters<typeof addOutfit>[1];
  lightLevel?: number; lightColor?: number; speed?: number; skull?: number; shield?: number;
  emblem?: number; passable?: number;
}): void {
  if (c.known) {
    out.addU16(0x62);
    out.addU32(c.id);
  } else {
    out.addU16(0x61);
    out.addU32(c.removeId ?? 0);
    out.addU32(c.id);
    out.addString(c.name ?? '');
  }
  out.addU8(c.health ?? 100);
  out.addU8(c.direction ?? 2);
  addOutfit(out, c.outfit ?? { lookType: 128, head: 78, body: 69, legs: 58, feet: 76 });
  out.addU8(c.lightLevel ?? 0);
  out.addU8(c.lightColor ?? 0);
  out.addU16(c.speed ?? 220);
  out.addU8(c.skull ?? 0);
  out.addU8(c.shield ?? 0);
  if (!c.known) out.addU8(c.emblem ?? 0);
  out.addU8(c.passable ?? 1);
}

/**
 * Throwaway 1024-bit RSA key pair for the tests only: the protocol is
 * configured with this public modulus, and the tests decrypt the 128-byte
 * block with the private exponent to check its plaintext layout.
 */
export const TEST_RSA_MODULUS = BigInt(
  '0xc1db67694bd8c4665b2c31ed656b850310406598fc4ae29d2cb4e139773e8cf8eaf709487998a294813c6801f8e56d52ad9bfce478346b341b2ab01c6d4603398569a111933dfe4099eee4b7fa1934e39b2c9f2df4633e9ef148e4db7e2e309051e7c06b6dd8ee08e2d2990c1a838f3ec7641b04a71c06e7736e34a8d046d081',
);
const TEST_RSA_PRIVATE_EXPONENT = BigInt(
  '0x80da3df53e45d9dd9312602944356056f5f167d67533ad46fd9548f2f270b0312fb47e061f54b613f186de3719621df54b9218592010ef84d5dddceb3832c626c6a71ce9aa0e1898701b1c9564bd3c4482c8281f9def619a7e50c45e9bc6509de02c5c7a903a74d10d30a4241da968d003369b176cb8062965e7de4b99358131',
);

/** What the server's tfs::rsa::decrypt does to the block (rsa.cpp, no padding). */
export function rsaDecryptBlock(block: Uint8Array): Uint8Array {
  return bigIntToBytes(modPow(bytesToBigInt(block), TEST_RSA_PRIVATE_EXPONENT, TEST_RSA_MODULUS), block.length);
}

/**
 * Write a map area exactly as GetMapDescription / GetFloorDescription do
 * (protocolgame.cpp:2360-2406): cells in floor, then x, then y order; a
 * non-empty cell flushes the pending skip as `[skip, 0xFF]` and writes its
 * things; 255 pending empties flush as `0xFF 0xFF`; the final skip is
 * flushed at the end. `cell` returns a writer for a tile, or null if empty.
 */
export function writeMapArea(
  out: OutputPacket,
  floors: number, width: number, height: number,
  cell: (floor: number, x: number, y: number) => ((o: OutputPacket) => void) | null,
): void {
  let skip = -1;
  for (let f = 0; f < floors; f++) {
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const tile = cell(f, x, y);
        if (tile) {
          if (skip >= 0) { out.addU8(skip); out.addU8(0xff); }
          skip = 0;
          tile(out);
        } else if (skip === 0xfe) {
          out.addU8(0xff); out.addU8(0xff);
          skip = -1;
        } else {
          skip++;
        }
      }
    }
  }
  if (skip >= 0) { out.addU8(skip); out.addU8(0xff); }
}
