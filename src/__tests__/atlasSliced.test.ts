import { describe, it, expect } from 'vitest';
import { ATLAS_SIZE, buildAtlasPages, buildAtlasPagesSliced, computeAtlasLayout } from '../lib/atlas';
import { SPRITE_SIZE, decodeSprite, parseSpr } from '../lib/spr';

/** Deterministic .spr with multi-run sprites, an empty slot and a truncated sprite. */
function buildRunSpr(count: number): ArrayBuffer {
  let seed = 7;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const bytes: number[] = [];
  const u16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
  u32(0x1234);
  u16(count);
  const table = bytes.length;
  for (let i = 0; i < count; i++) u32(0);
  for (let i = 0; i < count; i++) {
    if (i % 5 === 3) continue; // offset 0: empty sprite
    const offset = bytes.length;
    for (let b = 0; b < 4; b++) bytes[table + i * 4 + b] = (offset >> (8 * b)) & 0xff;
    bytes.push(255, 0, 255);
    const body: number[] = [];
    let pixels = 0;
    while (pixels < SPRITE_SIZE * SPRITE_SIZE) {
      const skip = rand(90);
      const colored = Math.min(rand(70), SPRITE_SIZE * SPRITE_SIZE - pixels - Math.min(skip, SPRITE_SIZE * SPRITE_SIZE - pixels));
      body.push(skip & 0xff, skip >> 8, colored & 0xff, colored >> 8);
      for (let p = 0; p < colored; p++) body.push(rand(256), rand(256), rand(256));
      pixels += skip + colored;
    }
    // Every seventh sprite claims more coloured pixels than its data holds.
    if (i % 7 === 6) body.length -= 2;
    bytes.push(body.length & 0xff, body.length >> 8, ...body);
  }
  return new Uint8Array(bytes).buffer;
}

/** The pre-optimisation build: decode each sprite to a buffer, then copy rows. */
function referencePages(buffer: ArrayBuffer, ids?: Iterable<number>): Map<number, Uint8Array> {
  const spr = parseSpr(buffer);
  const pages = new Map<number, Uint8Array>();
  for (const [id, loc] of computeAtlasLayout(spr.spriteCount, ids)) {
    const rgba = decodeSprite(spr, id);
    if (!rgba) continue;
    let page = pages.get(loc.page);
    if (!page) pages.set(loc.page, page = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4));
    for (let row = 0; row < SPRITE_SIZE; row++) {
      page.set(rgba.subarray(row * SPRITE_SIZE * 4, (row + 1) * SPRITE_SIZE * 4), ((loc.y + row) * ATLAS_SIZE + loc.x) * 4);
    }
  }
  return pages;
}

/** Fast page comparison; toEqual on 16 MB typed arrays takes seconds. */
function expectSamePages(actual: Map<number, Uint8Array>, expected: Map<number, Uint8Array>) {
  expect([...actual.keys()]).toEqual([...expected.keys()]);
  for (const [key, page] of expected) {
    const other = actual.get(key)!;
    expect(other.length).toBe(page.length);
    let firstDiff = -1;
    for (let i = 0; i < page.length; i++) if (page[i] !== other[i]) { firstDiff = i; break; }
    expect(firstDiff).toBe(-1);
  }
  // Guard against comparing two empty atlases.
  expect([...expected.values()].some(page => page.some(byte => byte !== 0))).toBe(true);
}

describe('atlas page decoding', () => {
  const buffer = buildRunSpr(150);

  it('matches the per-sprite decoder byte for byte', () => {
    expectSamePages(buildAtlasPages(parseSpr(buffer)), referencePages(buffer));
  });

  it('honours a referenced subset, skipping pages with only empty sprites', () => {
    const ids = [4, 9, 20, 77, 140];
    const pages = buildAtlasPages(parseSpr(buffer), ids);
    expectSamePages(pages, referencePages(buffer, ids));
    expect(buildAtlasPages(parseSpr(buffer), [4, 9]).size).toBe(0);
  });

  it('produces the same pages when sliced, yielding between slices', async () => {
    let yields = 0;
    const pages = await buildAtlasPagesSliced(parseSpr(buffer), undefined, 0, async () => { yields++; });
    expect(yields).toBeGreaterThan(1);
    expectSamePages(pages, referencePages(buffer));
  });
});
