// .dat attribute bytes for items, from a server's items.otb and from the
// official appearance flags.

import { DatAttr } from '../../src/lib/dat';
import { OtbFlags, OtbGroups, type OtbItem } from '../../src/lib/otb';

/** Sprite hashes of an item whose pictures are all empty (one, two and four cells). */
const BLANK_HASHES = new Set([
  '4b1b1c88ff2faf290ebc392b116d101c', '79c06b5e53d2e403726289021edfeeb0', 'c1db8a16fe29fbf869f2dd4bd94a498e',
]);

export const hexHash = (hash: Uint8Array): string => [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');

export function isBlankHash(hash: Uint8Array | undefined): boolean {
  return hash !== undefined && BLANK_HASHES.has(hexHash(hash));
}

class AttributeList {
  private readonly entries = new Map<number, number[]>();

  set(attr: number, ...values: number[]): void {
    this.entries.set(attr, values.flatMap((value) => [value & 0xff, (value >>> 8) & 0xff]));
  }
  /** Ascending, as .dat files store them. */
  bytes(): number[] {
    return [...this.entries].sort(([a], [b]) => a - b).flatMap(([attr, data]) => [attr, ...data]);
  }
}

/**
 * What the server's packets and stack positions depend on. The server reads
 * these from its items.otb, so the client has to use the same answers.
 */
function addServerRules(attrs: AttributeList, item: OtbItem, speed?: number): void {
  const { flags, group, topOrder } = item;
  if (group === OtbGroups.Ground) attrs.set(DatAttr.Ground, speed ?? item.speed ?? 100);
  else if (topOrder === 1) attrs.set(DatAttr.GroundBorder);
  else if (topOrder === 2) attrs.set(DatAttr.OnBottom);
  else if (topOrder === 3) attrs.set(DatAttr.OnTop);
  if (group === OtbGroups.Container) attrs.set(DatAttr.Container);
  if (flags & OtbFlags.Stackable) attrs.set(DatAttr.Stackable);
  if (group === OtbGroups.Fluid) attrs.set(DatAttr.FluidContainer);
  if (group === OtbGroups.Splash) attrs.set(DatAttr.Splash);
}

/** Attributes of an item known from items.otb alone. */
export function otbItemAttrs(item: OtbItem): number[] {
  const attrs = new AttributeList();
  const has = (bit: number) => (item.flags & bit) !== 0;
  addServerRules(attrs, item);
  if (has(OtbFlags.ForceUse)) attrs.set(DatAttr.ForceUse);
  if (has(OtbFlags.Useable)) attrs.set(DatAttr.MultiUse);
  if (has(OtbFlags.Readable)) attrs.set(DatAttr.WritableOnce, 255);
  if (has(OtbFlags.BlockSolid)) attrs.set(DatAttr.NotWalkable);
  if (!has(OtbFlags.Moveable)) attrs.set(DatAttr.NotMoveable);
  if (has(OtbFlags.BlockProjectile)) attrs.set(DatAttr.BlockProjectile);
  if (has(OtbFlags.BlockPathfind)) attrs.set(DatAttr.NotPathable);
  if (has(OtbFlags.Pickupable)) attrs.set(DatAttr.Pickupable);
  if (has(OtbFlags.Hangable)) attrs.set(DatAttr.Hangable);
  // Bit 18 marks what hangs on a south wall, bit 17 on an east wall.
  if (has(1 << 18)) attrs.set(DatAttr.HookSouth);
  if (has(1 << 17)) attrs.set(DatAttr.HookEast);
  if (has(OtbFlags.Rotatable)) attrs.set(DatAttr.Rotatable);
  if (item.lightLevel) attrs.set(DatAttr.Light, item.lightLevel, item.lightColor ?? 215);
  if (has(OtbFlags.HasHeight)) attrs.set(DatAttr.Elevation, 8);
  if (item.minimapColor) attrs.set(DatAttr.MinimapColor, item.minimapColor);
  if (item.group === OtbGroups.Ground) attrs.set(DatAttr.FullGround);
  return attrs.bytes();
}

/** Appearance flags: number, .dat attribute, and which data fields follow as u16. */
const FLAGS: ReadonlyArray<readonly [flag: number, attr: number, ...fields: number[]]> = [
  [8, DatAttr.ForceUse],
  [9, DatAttr.MultiUse],
  [10, DatAttr.Writable, 1],
  [11, DatAttr.WritableOnce, 1],
  [13, DatAttr.NotWalkable],
  [14, DatAttr.NotMoveable],
  [15, DatAttr.BlockProjectile],
  [16, DatAttr.NotPathable],
  [18, DatAttr.Pickupable],
  [20, DatAttr.Hangable],
  [22, DatAttr.Rotatable],
  [23, DatAttr.Light, 1, 2],
  [24, DatAttr.DontHide],
  [25, DatAttr.Translucent],
  [26, DatAttr.Displacement, 1, 2],
  [27, DatAttr.Elevation, 1],
  [28, DatAttr.LyingCorpse],
  [29, DatAttr.AnimateAlways],
  [30, DatAttr.MinimapColor, 1],
  [31, DatAttr.LensHelp, 1],
  [32, DatAttr.FullGround],
  [33, DatAttr.Look],
  [34, DatAttr.Cloth, 1],
  [35, DatAttr.Usable, 1],
  [37, DatAttr.Wrapable],
  [38, DatAttr.Unwrapable],
  [39, DatAttr.TopEffect],
];
const HOOK_FLAG = 21;
const GROUND_FLAG = 1;

/** Attributes of an official appearance; `item` is its items.otb entry, for items. */
export function appearanceAttrs(flags: ReadonlyMap<number, ReadonlyMap<number, number>>, item?: OtbItem): number[] {
  const attrs = new AttributeList();
  for (const [flag, attr, ...fields] of FLAGS) {
    const data = flags.get(flag);
    if (data) attrs.set(attr, ...fields.map((field) => data.get(field) ?? 0));
  }
  const hook = flags.get(HOOK_FLAG)?.get(1);
  if (hook === 1) attrs.set(DatAttr.HookSouth);
  if (hook === 2) attrs.set(DatAttr.HookEast);
  if (item) addServerRules(attrs, item, flags.get(GROUND_FLAG)?.get(1));
  return attrs.bytes();
}
