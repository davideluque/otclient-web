import { describe, it, expect, vi } from 'vitest';
import { buildSpriteAtlas } from '../lib/spriteAtlas';
import * as tileRenderer from '../lib/tileRenderer';
import { DatAttr, ITEM_ID_OFFSET } from '../lib/dat';

function pushU16(bytes: number[], value: number) {
  bytes.push(value & 0xff, (value >> 8) & 0xff);
}
function pushU32(bytes: number[], value: number) {
  bytes.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff);
}

function minimalFrameGroup(spriteId: number): number[] {
  const bytes: number[] = [];
  bytes.push(1, 1); // width, height (1x1, no exactSize byte)
  bytes.push(1, 1, 1, 1, 1); // layers, patX, patY, patZ, phases
  pushU16(bytes, spriteId);
  return bytes;
}

/** 1 item (id 100), no creatures/effects/missiles, referencing sprite 1. */
function buildDat(): ArrayBuffer {
  const bytes: number[] = [];
  pushU32(bytes, 0xdeadbeef); // signature
  pushU16(bytes, ITEM_ID_OFFSET); // max item id = 100 → 1 item
  pushU16(bytes, 0); // creatures
  pushU16(bytes, 0); // effects
  pushU16(bytes, 0); // missiles
  bytes.push(DatAttr.Last); // no attributes
  bytes.push(...minimalFrameGroup(1));
  return new Uint8Array(bytes).buffer;
}

/** 1 item (sprite 1) + 1 effect (sprite 2) + 1 missile (sprite 3). */
function buildDatWithEffects(): ArrayBuffer {
  const bytes: number[] = [];
  pushU32(bytes, 0xdeadbeef); // signature
  pushU16(bytes, ITEM_ID_OFFSET);
  pushU16(bytes, 0); // creatures
  pushU16(bytes, 1); // effects
  pushU16(bytes, 1); // missiles
  for (const spriteId of [1, 2, 3]) {
    bytes.push(DatAttr.Last);
    bytes.push(...minimalFrameGroup(spriteId));
  }
  return new Uint8Array(bytes).buffer;
}

/** .spr with N single-red-pixel sprites. */
function buildSpr(count: number): ArrayBuffer {
  const bytes: number[] = [];
  pushU32(bytes, 0); // signature
  pushU16(bytes, count);

  const offsetTableStart = bytes.length;
  for (let i = 0; i < count; i++) pushU32(bytes, 0);

  for (let i = 0; i < count; i++) {
    const offset = bytes.length;
    bytes[offsetTableStart + i * 4] = offset & 0xff;
    bytes[offsetTableStart + i * 4 + 1] = (offset >> 8) & 0xff;
    bytes[offsetTableStart + i * 4 + 2] = (offset >> 16) & 0xff;
    bytes[offsetTableStart + i * 4 + 3] = (offset >> 24) & 0xff;
    bytes.push(0xff, 0x00, 0xff); // color key
    const pixelData: number[] = [];
    pushU16(pixelData, 0); // transparent count
    pushU16(pixelData, 1); // colored count
    pixelData.push(255, 0, 0);
    pushU16(bytes, pixelData.length);
    bytes.push(...pixelData);
  }
  return new Uint8Array(bytes).buffer;
}

describe('buildSpriteAtlas', () => {
  it('wires .dat → datIndex with the parsed item', () => {
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    expect(atlas.datIndex.has(ITEM_ID_OFFSET)).toBe(true);
    expect(atlas.dat.items).toHaveLength(1);
  });

  it('builds atlas layout for the sprite referenced by the .dat', () => {
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    expect(atlas.layout.get(1)).toEqual({ page: 0, x: 0, y: 0 });
  });

  it('exposes a .get() that returns a Texture for known sprite IDs', () => {
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    const tex = atlas.get(1);
    expect(tex).not.toBeNull();
    expect(tex?.frame.width).toBe(32);
    expect(tex?.frame.height).toBe(32);
  });

  it('samples the last row of the sprite when its bottom edge crosses a pixel centre', () => {
    const { uvs, source } = buildSpriteAtlas(buildDat(), buildSpr(1)).get(1)!;
    const tile = 96;
    const sample = (t: number) => Math.floor((uvs.y0 + t * (uvs.y3 - uvs.y0)) * source.height);
    // With 877 pixels above chat the tiles in rows -3 and +2 end at 198.5 and 678.5.
    for (const [row, pixel] of [[-3, 198], [2, 678]]) {
      const top = 877 / 2 + (row - 0.5) * tile;
      expect(sample((pixel + 0.5 - top) / tile)).toBe(31);
    }
    // At an integer origin each texel still occupies exactly three pixels.
    for (let i = 0; i < tile; i++) expect(sample((i + 0.5) / tile)).toBe(Math.floor(i / 3));
  });

  it('indexes effects and missiles by their 1-based ids, with sprites in the atlas', () => {
    const atlas = buildSpriteAtlas(buildDatWithEffects(), buildSpr(3));
    expect(atlas.effectIndex.get(1)?.frameGroup.spriteIds).toEqual([2]);
    expect(atlas.missileIndex.get(1)?.frameGroup.spriteIds).toEqual([3]);
    // Their sprites are collected into the atlas, not just indexed.
    expect(atlas.get(2)).not.toBeNull();
    expect(atlas.get(3)).not.toBeNull();
  });

  it('returns null for unknown sprite IDs', () => {
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    expect(atlas.get(9999)).toBeNull();
  });

  it('memoises .get() — repeated calls return the same Texture instance', () => {
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    expect(atlas.get(1)).toBe(atlas.get(1));
  });

  it('memoises .get() null misses — underlying slice runs once per unknown id', () => {
    // Spy *before* building so the construction-time call (which probes
    // the layout once during atlas creation) is captured in `mockClear`.
    const spy = vi.spyOn(tileRenderer, 'getSpriteTexture');
    const atlas = buildSpriteAtlas(buildDat(), buildSpr(1));
    spy.mockClear();
    atlas.get(9999);
    atlas.get(9999);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
