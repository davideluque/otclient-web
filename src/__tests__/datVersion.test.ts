import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { writeDat } from '../../scripts/lib/assetWriter';
import { parseDat, parseThings, datAttrRemap, DatAttr, DEFAULT_DAT_VERSION } from '../lib/dat';
import { parseDat as legacyParseDat } from './fixtures/legacyDat';

function u16(b: number[], v: number) { b.push(v & 0xff, v >> 8); }

/** One item, no creatures/effects/missiles, with the given raw attribute bytes. */
function singleItemDat(attrBytes: number[]): ArrayBuffer {
  const b: number[] = [0x33, 0x5a, 0x9d, 0x43];
  u16(b, 100); u16(b, 0); u16(b, 0); u16(b, 0);
  b.push(...attrBytes, 0xff);
  b.push(1, 1, 1, 1, 1, 1, 1);
  u16(b, 7);
  return new Uint8Array(b).buffer;
}

describe('datAttrRemap', () => {
  it('is the identity for 7.x (<780) and 8.6+', () => {
    for (const v of [740, 755, 760, 772, 860, 960]) {
      const r = datAttrRemap(v);
      for (let a = 0; a < 256; a++) expect(r(a)).toBe(a);
    }
  });
  it('rejects the unverified 7.80-8.54 range', () => {
    expect(() => datAttrRemap(800)).toThrow(/Unsupported/);
  });
  it('defaults to 7.6', () => {
    expect(DEFAULT_DAT_VERSION).toBe(760);
  });
});

describe('parseDat versions', () => {
  it('parses an 8.6-style item with the 8.6 flag order', () => {
    // Ground(0)+speed, Light(21)+2xU16, Displacement(24)+2xU16, MinimapColor(28)+U16, FullGround(30)
    const bytes = [0, 150, 0, 21, 3, 0, 5, 0, 24, 8, 0, 8, 0, 28, 24, 0, 30];
    const dat = parseDat(singleItemDat(bytes), 860);
    const attrs = dat.items[0].attrs;
    expect(attrs.get(DatAttr.Ground)).toBe(150);
    expect(attrs.get(DatAttr.Light)).toEqual({ intensity: 3, color: 5 });
    expect(attrs.get(DatAttr.Displacement)).toEqual({ x: 8, y: 8 });
    expect(attrs.get(DatAttr.MinimapColor)).toBe(24);
    expect(attrs.get(DatAttr.FullGround)).toBe(true);
  });
  it('keeps byte 23 under key 23 for 7.6', () => {
    expect(parseDat(singleItemDat([23]), 760).items[0].attrs.get(23)).toBe(true);
  });
  it('defaults to the legacy 7.6 result', () => {
    const buf = singleItemDat([0, 1, 0, 8, 9, 0, 28, 5, 0]);
    expect(parseDat(buf)).toEqual(legacyParseDat(buf));
  });
});

describe('parseThings', () => {
  const animation = { async: true, loopCount: -1, startPhase: -1, durations: [[1, 2], [70000, 80000]] as Array<[number, number]> };
  const bytes = writeDat({
    web: true,
    items: [{ attrs: [0, 150, 0, 34, 4, 0, 35, 37], groups: [{ phases: 2, animation, spriteIds: [70000, 5] }] }],
    creatures: [
      { groups: [{ type: 1, spriteIds: [8] }, { type: 0, spriteIds: [7] }] },
      { groups: [{ type: 1, spriteIds: [9] }] },
    ],
  });

  it('reads 4-byte sprite ids, later attributes and animation timing', () => {
    const [item] = parseThings(bytes.buffer).items;
    expect([...item.attrs]).toEqual([[DatAttr.Ground, 150], [DatAttr.Usable, 4], [DatAttr.Wrapable, true], [DatAttr.TopEffect, true]]);
    expect(item.frameGroup.spriteIds).toEqual([70000, 5]);
    expect(item.frameGroup.animation).toEqual({
      async: true, loopCount: -1, startPhase: -1, durations: [{ min: 1, max: 2 }, { min: 70000, max: 80000 }],
    });
  });

  it('tells standing from walking groups by their type', () => {
    const [both, one] = parseThings(bytes.buffer).creatures;
    expect([both.frameGroup.spriteIds, both.walkGroup?.spriteIds]).toEqual([[7], [8]]);
    expect([one.frameGroup.spriteIds, one.walkGroup]).toEqual([[9], undefined]);
  });

  it('rejects truncated files, leftovers and unknown attributes', () => {
    expect(() => parseThings(bytes.slice(0, -1).buffer)).toThrow(/Truncated/);
    expect(() => parseThings(new Uint8Array([...bytes, 0]).buffer)).toThrow(/1 bytes left/);
    expect(() => parseThings(writeDat({ web: true, items: [{ attrs: [99], groups: [{ spriteIds: [1] }] }] }).buffer)).toThrow(/unknown attribute 99/);
  });
});

// Assets are not committed; set DAT_760_PATH to point at another copy.
const REAL_DAT = process.env.DAT_760_PATH ?? new URL('../../public/assets/760/Tibia.dat', import.meta.url);
describe.skipIf(!existsSync(REAL_DAT))('real 7.6 Tibia.dat', () => {
  it('parses identically to the pre-versioning parser', () => {
    const b = readFileSync(REAL_DAT);
    const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    expect(parseDat(buf, 760)).toEqual(legacyParseDat(buf));
    expect(parseDat(buf)).toEqual(legacyParseDat(buf));
  });
});
