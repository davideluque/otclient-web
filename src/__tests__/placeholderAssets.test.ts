import { describe, expect, it } from 'vitest';
import { buildPlaceholderAssets, PLACEHOLDER_EFFECTS, PLACEHOLDER_MISSILES, PLACEHOLDER_OUTFITS } from '../../scripts/lib/placeholderAssets';
import { DatAttr, parseDat, type ThingType } from '../lib/dat';
import { decodeSprite, parseSpr } from '../lib/spr';
import { OtbFlags, OtbGroups, type OtbFile, type OtbItem } from '../lib/otb';

const BLANK_HASH = Uint8Array.from('4b1b1c88ff2faf290ebc392b116d101c'.match(/../g)!, (h) => parseInt(h, 16));

const item = (clientId: number, group: number, flags: number, extra: Partial<OtbItem> = {}): OtbItem =>
  ({ serverId: clientId, clientId, group, flags, ...extra });

const items = [
  item(100, OtbGroups.Ground, OtbFlags.Moveable, { speed: 150, minimapColor: 24 }),
  item(101, 0, OtbFlags.BlockSolid | OtbFlags.BlockProjectile, { topOrder: 2 }),
  item(102, 0, OtbFlags.Stackable | OtbFlags.Pickupable | OtbFlags.Moveable),
  item(103, OtbGroups.Fluid, OtbFlags.Pickupable | OtbFlags.Moveable),
  item(104, OtbGroups.Splash, 0),
  item(105, OtbGroups.Container, OtbFlags.Pickupable | OtbFlags.Moveable),
  // 106 is missing from the OTB; 107 is an invisible item.
  item(107, 0, 0, { spriteHash: BLANK_HASH }),
  item(108, 0, 1 << 24 | OtbFlags.AlwaysOnTop, { topOrder: 3, wareId: 108, name: 'lamp' }),
];

describe('buildPlaceholderAssets', () => {
  const assets = buildPlaceholderAssets({ items } as unknown as OtbFile);
  const dat = parseDat(assets.dat.buffer, 860);
  const spr = parseSpr(assets.spr.buffer);
  const byId = new Map<number, ThingType>(dat.items.map((t) => [t.id, t]));
  const has = (id: number, attr: number) => byId.get(id)!.attrs.has(attr);

  it('covers every client id and enough creatures, effects and missiles', () => {
    expect(dat.itemCount).toBe(108);
    expect(dat.creatures).toHaveLength(PLACEHOLDER_OUTFITS);
    expect(dat.effects).toHaveLength(PLACEHOLDER_EFFECTS);
    expect(dat.missiles).toHaveLength(PLACEHOLDER_MISSILES);
  });

  it('gives each item the flags the server reads from the OTB', () => {
    for (const { clientId, group, flags } of items) {
      expect(has(clientId, DatAttr.Ground)).toBe(group === OtbGroups.Ground);
      expect(has(clientId, DatAttr.Container)).toBe(group === OtbGroups.Container);
      expect(has(clientId, DatAttr.FluidContainer)).toBe(group === OtbGroups.Fluid);
      expect(has(clientId, DatAttr.Splash)).toBe(group === OtbGroups.Splash);
      expect(has(clientId, DatAttr.Stackable)).toBe((flags & OtbFlags.Stackable) !== 0);
      expect(has(clientId, DatAttr.NotWalkable)).toBe((flags & OtbFlags.BlockSolid) !== 0);
    }
    expect(byId.get(100)!.attrs.get(DatAttr.Ground)).toBe(150);
    expect(byId.get(108)!.attrs.get(DatAttr.Market)).toMatchObject({ tradeAs: 108, name: 'lamp' });
  });

  it('draws visible items and leaves invisible ones empty', () => {
    const things = [...dat.items, ...dat.creatures, ...dat.effects, ...dat.missiles];
    for (const id of new Set(things.flatMap((t) => t.frameGroup.spriteIds))) {
      if (id !== 0) expect(decodeSprite(spr, id)).not.toBeNull();
    }
    expect(byId.get(107)!.frameGroup.spriteIds).toEqual([0]);
    expect(byId.get(101)!.frameGroup.spriteIds[0]).toBeGreaterThan(0);
    expect(byId.get(108)!.frameGroup.animationPhases).toBe(2);
  });
});
