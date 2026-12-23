// Flat-colour stand-ins for the game's pictures that agree with a given
// items.otb: same item ids, wire flags and walkability. Nothing here comes
// from real game files.

import { OtbFlags, OtbGroups, type OtbItem } from '../../src/lib/otb';
import { writeDat, type AnimationSpec, type GroupSpec, type ThingSpec } from './assetWriter';
import { isBlankHash, otbItemAttrs } from './itemAttributes';

export const PLACEHOLDER_OUTFITS = 2100;
export const PLACEHOLDER_EFFECTS = 400;
export const PLACEHOLDER_MISSILES = 200;

type Rgb = readonly [number, number, number];
/** Colour of pixel (x, y) of a drawing, null where transparent. */
type Paint = (x: number, y: number) => Rgb | null;

/** The 6x6x6 colour cube Tibia's automap uses. */
function automapColor(index: number): Rgb {
  return [Math.floor(index / 36) % 6 * 51, Math.floor(index / 6) % 6 * 51, index % 6 * 51];
}

/** One of `steps` evenly spaced hues. */
function hue(index: number, steps: number): Rgb {
  const h = (index % steps) / steps * 6;
  const channel = (n: number) => {
    const k = (n + h) % 6;
    return Math.round(60 + 170 * Math.max(0, Math.min(1, Math.min(k, 4 - k))));
  };
  return [channel(5), channel(3), channel(1)];
}

function shade(color: Rgb, factor: number): Rgb {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return [c(color[0]), c(color[1]), c(color[2])];
}

const disc = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

/** Collects unique sprites; the same key always returns the same ids. */
class SpriteBank {
  readonly sprites: Uint8Array[] = [];
  private readonly ids = new Map<string, number>();

  /** Id of the 32x32 cell (cellX, cellY) of a drawing. */
  id(key: string, paint: Paint, cellX = 0, cellY = 0): number {
    const cellKey = `${key}/${cellX}/${cellY}`;
    const known = this.ids.get(cellKey);
    if (known !== undefined) return known;
    const rgba = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const color = paint(cellX * 32 + x, cellY * 32 + y);
      if (color) rgba.set([...color, 255], (y * 32 + x) * 4);
    }
    this.sprites.push(rgba);
    this.ids.set(cellKey, this.sprites.length);
    return this.sprites.length;
  }
}

const ITEM_HUES = 24;

function groundPaint(color: Rgb, variant: number): Paint {
  return (x, y) => x === 0 || y === 0
    ? shade(color, 0.85)
    : (x * 7 + y * 13 + variant * 5) % 29 === 0 ? shade(color, 1.2) : color;
}

function itemDrawing(item: OtbItem): { key: string; paint: (variant: number) => Paint } {
  const { flags, group, clientId } = item;
  const own = hue(clientId, ITEM_HUES);
  const mapped = item.minimapColor ? automapColor(item.minimapColor) : undefined;
  const colorKey = mapped ? `m${item.minimapColor}` : `h${clientId % ITEM_HUES}`;
  const color = mapped ?? own;
  if (group === OtbGroups.Ground) return { key: `ground:${colorKey}`, paint: (v) => groundPaint(color, v) };
  if (group === OtbGroups.Container) {
    const held = (flags & OtbFlags.Pickupable) !== 0;
    return held
      ? { key: 'bag', paint: () => (x, y) => x < 6 || x > 25 || y < 9 || y > 26 ? null : y < 14 ? [150, 95, 40] : y === 14 ? [60, 35, 10] : [115, 70, 30] }
      : { key: 'box', paint: () => (x, y) => x < 3 || x > 28 || y < 5 || y > 28 ? null : x === 3 || x === 28 || y === 5 || y === 28 || y === 13 ? [70, 40, 10] : [170, 115, 55] };
  }
  if (group === OtbGroups.Fluid) {
    return { key: 'flask', paint: (v) => (x, y) => x > 12 && x < 19 && y > 5 && y < 13 ? [210, 220, 230] : disc(x, y, 16, 20, 8) ? hue(v, 8) : null };
  }
  if (group === OtbGroups.Splash) {
    return { key: 'splash', paint: (v) => (x, y) => disc(x, y, 14, 18, 9) || disc(x, y, 22, 13, 5) ? shade(hue(v, 8), 0.8) : null };
  }
  if (flags & OtbFlags.Stackable) {
    const h = clientId % ITEM_HUES;
    return {
      key: `pile:${h}`,
      paint: (v) => (x, y) => {
        for (let n = v; n >= 0; n--) {
          const cx = 9 + (n % 3) * 7, cy = 24 - Math.floor(n / 3) * 7;
          if (disc(x, y, cx, cy, 4)) return disc(x, y, cx, cy, 2) ? shade(own, 1.2) : own;
        }
        return null;
      },
    };
  }
  if (flags & OtbFlags.Pickupable) {
    return { key: `loot:${clientId % ITEM_HUES}`, paint: () => (x, y) => {
      const d = Math.abs(x - 16) + Math.abs(y - 16);
      return d > 11 ? null : d > 9 ? [20, 20, 20] : own;
    } };
  }
  if (item.topOrder === 1) {
    return { key: `border:${colorKey}`, paint: () => (x, y) => y > 25 && (x + y) % 3 ? shade(color, 0.9) : null };
  }
  if (item.topOrder === 3) {
    return { key: `arch:${colorKey}`, paint: () => (x, y) => x < 4 || y < 4 ? shade(color, 0.7) : null };
  }
  if (flags & OtbFlags.BlockSolid) {
    if (flags & OtbFlags.BlockProjectile) {
      return { key: `wall:${colorKey}`, paint: () => (x, y) => y % 8 === 0 || (x + (Math.floor(y / 8) % 2) * 8) % 16 === 0 ? shade(color, 0.45) : shade(color, 0.8) };
    }
    return { key: `block:${colorKey}`, paint: () => (x, y) => x < 5 || x > 26 || y < 5 || y > 28 ? null : x === y || x === 31 - y ? shade(color, 0.5) : shade(color, 0.9) };
  }
  return { key: `deco:${colorKey}`, paint: () => (x, y) => disc(x, y, 9, 11, 3) || disc(x, y, 21, 21, 3) ? color : null };
}

const ITEM_ANIMATION: AnimationSpec = { async: false, loopCount: 0, startPhase: 0, durations: [[400, 600], [400, 600]] };
/** Bit 24 of the OTB flags: the item has more than one frame. */
const OTB_ANIMATED = 1 << 24;

function itemThing(item: OtbItem | undefined, bank: SpriteBank): ThingSpec {
  const attrs = item ? otbItemAttrs(item) : [];
  if (!item || isBlankHash(item.spriteHash)) return { attrs, groups: [{ spriteIds: [0] }] };

  const { key, paint } = itemDrawing(item);
  const patterned = (item.flags & OtbFlags.Stackable) !== 0
    || item.group === OtbGroups.Fluid || item.group === OtbGroups.Splash;
  const patterns = patterned ? 8 : item.group === OtbGroups.Ground ? 4 : 1;
  const animated = !patterned && (item.flags & OTB_ANIMATED) !== 0;
  const spriteIds: number[] = [];
  for (let phase = 0; phase < (animated ? 2 : 1); phase++) for (let v = 0; v < patterns; v++) {
    const draw = paint(v);
    spriteIds.push(bank.id(`${key}:${v}:${phase}`, phase === 0 ? draw : (x, y) => {
      const c = draw(x, y);
      return c && shade(c, 1.25);
    }));
  }
  const group: GroupSpec = { spriteIds };
  if (patterns === 8) { group.patternX = 4; group.patternY = 2; }
  if (patterns === 4) { group.patternX = 2; group.patternY = 2; }
  if (animated) { group.phases = 2; group.animation = ITEM_ANIMATION; }
  return { attrs, groups: [group] };
}

// Mask marker colours of the outfit layer: head, body, legs, feet.
const HEAD: Rgb = [255, 255, 0], BODY: Rgb = [255, 0, 0], LEGS: Rgb = [0, 255, 0], FEET: Rgb = [0, 0, 255];

/** Which part of a 32x32 figure a pixel belongs to. pose 0 stands, 1 and 2 are strides. */
function figurePart(x: number, y: number, direction: number, pose: number): Rgb | 'edge' | 'eye' | null {
  const swing = pose === 0 ? 0 : pose === 1 ? 3 : -3;
  const cx = 16;
  if (direction !== 0 && disc(x, y, cx + (direction === 1 ? 3 : direction === 3 ? -3 : 0), 8, 1)) return 'eye';
  if (disc(x, y, cx, 8, 5)) return HEAD;
  if (disc(x, y, cx, 8, 6)) return 'edge';
  if (y >= 14 && y <= 22 && Math.abs(x - cx) <= 6) return Math.abs(x - cx) === 6 || y === 14 ? 'edge' : BODY;
  const leg = x < cx ? -1 : 1;
  const foot = 29 + (leg * swing > 0 ? 1 : leg * swing < 0 ? -2 : 0);
  if (y > 22 && y <= foot && Math.abs(x - cx) >= 1 && Math.abs(x - cx) <= 4) return y > foot - 3 ? FEET : LEGS;
  return null;
}

const CREATURE_HUES = 24;
/** Eight walking frames cycling stride, stand, other stride, stand. */
const WALK_POSES = [1, 1, 0, 0, 2, 2, 0, 0];

function creatureThing(lookType: number, bank: SpriteBank): ThingSpec {
  // Every tenth creature is a 64x64 one; those share fewer colours.
  const size = lookType % 10 === 7 ? 2 : 1;
  const hueIndex = lookType % (size === 2 ? 6 : CREATURE_HUES);
  const edge = shade(hue(hueIndex, size === 2 ? 6 : CREATURE_HUES), 0.8);
  // Some player outfits also carry addon (Y) and mount (Z) patterns.
  const rich = size === 1 && lookType % 10 === 8;
  const patternY = rich ? 3 : 1, patternZ = rich ? 2 : 1;
  const group = (type: number, poses: readonly number[], animation?: AnimationSpec): GroupSpec => {
    const spriteIds: number[] = [];
    for (const pose of poses) for (let yz = 0; yz < patternY * patternZ; yz++) for (let dir = 0; dir < 4; dir++) {
      const part = (x: number, y: number) => figurePart(Math.floor(x / size), Math.floor(y / size), dir, pose);
      const base: Paint = (x, y) => {
        const p = part(x, y);
        return p === null ? null : p === 'edge' ? edge : p === 'eye' ? [0, 0, 0] : [235, 235, 235];
      };
      const mask: Paint = (x, y) => {
        const p = part(x, y);
        return p === null || typeof p === 'string' ? null : p;
      };
      // Within a pattern the anchor cell (bottom right) comes first.
      for (const [layer, paint] of [[`creature:${size}:${hueIndex}`, base], [`mask:${size}`, mask]] as const) {
        for (let h = 0; h < size; h++) for (let w = 0; w < size; w++) {
          spriteIds.push(yz % 3 > 0 ? 0 : bank.id(`${layer}:${dir}:${pose}`, paint, size - 1 - w, size - 1 - h));
        }
      }
    }
    return { type, width: size, height: size, layers: 2, patternX: 4, patternY, patternZ, phases: poses.length, animation, spriteIds };
  };
  return {
    groups: [
      group(0, [0]),
      group(1, WALK_POSES, { async: false, loopCount: 0, startPhase: 0, durations: WALK_POSES.map(() => [60, 60]) }),
    ],
  };
}

const EFFECT_PHASES = 8;

function effectThing(id: number, bank: SpriteBank): ThingSpec {
  const h = id % 16;
  const color = hue(h, 16);
  return {
    groups: [{
      phases: EFFECT_PHASES,
      animation: { async: false, loopCount: 1, startPhase: 0, durations: Array.from({ length: EFFECT_PHASES }, () => [100, 100]) },
      spriteIds: Array.from({ length: EFFECT_PHASES }, (_, p) => bank.id(`effect:${h}:${p}`, (x, y) => {
        const d = Math.hypot(x - 16, y - 16);
        return Math.abs(d - (2 + p * 2)) < 1.8 ? color : null;
      })),
    }],
  };
}

function missileThing(id: number, bank: SpriteBank): ThingSpec {
  const h = id % 16;
  const color = hue(h, 16);
  const spriteIds: number[] = [];
  for (let py = 0; py < 3; py++) for (let px = 0; px < 3; px++) {
    const dx = px - 1, dy = py - 1, length = Math.hypot(dx, dy) || 1;
    spriteIds.push(bank.id(`missile:${h}:${px}${py}`, (x, y) => {
      const along = ((x - 16) * dx + (y - 16) * dy) / length;
      const across = Math.abs((x - 16) * dy - (y - 16) * dx) / length;
      if (dx === 0 && dy === 0) return disc(x, y, 16, 16, 4) ? color : null;
      if (along > 4 && along < 11 && across < 11 - along) return [250, 250, 250];
      return Math.abs(along) <= 10 && across < 1.5 ? color : null;
    }));
  }
  return { groups: [{ patternX: 3, patternY: 3, spriteIds }] };
}

export interface PlaceholderAssets {
  /** The things file of docs/assets-860.md. */
  things: Uint8Array<ArrayBuffer>;
  /** 32x32 RGBA cells, sprite 1 first. */
  sprites: Uint8Array[];
}

/** One item of every kind, for tests that need no particular server. */
export const SAMPLE_ITEMS: readonly OtbItem[] = [
  { flags: 0, group: OtbGroups.Ground, speed: 150, minimapColor: 24 },
  { flags: OtbFlags.BlockSolid | OtbFlags.BlockProjectile, group: 0, topOrder: 2 },
  { flags: OtbFlags.Stackable | OtbFlags.Pickupable | OtbFlags.Moveable, group: 0 },
  { flags: OtbFlags.Pickupable | OtbFlags.Moveable, group: OtbGroups.Fluid },
  { flags: 0, group: OtbGroups.Splash },
  { flags: OtbFlags.Pickupable | OtbFlags.Moveable, group: OtbGroups.Container },
  { flags: OTB_ANIMATED, group: 0, topOrder: 3, lightLevel: 7, lightColor: 206 },
  { flags: OtbFlags.Pickupable | OtbFlags.Moveable, group: 0 },
].map((item, i) => ({ ...item, serverId: 100 + i, clientId: 100 + i }));

/** `items` come from an items.otb parsed with `spriteHashes`, so invisible items stay invisible. */
export function buildPlaceholderAssets(items: readonly OtbItem[] = SAMPLE_ITEMS): PlaceholderAssets {
  const byClientId = new Map<number, OtbItem>();
  let last = 99;
  for (const item of items) {
    if (item.clientId < 100) continue;
    if (!byClientId.has(item.clientId)) byClientId.set(item.clientId, item);
    last = Math.max(last, item.clientId);
  }
  const bank = new SpriteBank();
  const list = (count: number, make: (id: number) => ThingSpec) => Array.from({ length: count }, (_, i) => make(i + 1));
  const things = writeDat({
    signature: 0x504c4344,
    items: list(last - 99, (n) => itemThing(byClientId.get(n + 99), bank)),
    creatures: list(PLACEHOLDER_OUTFITS, (id) => creatureThing(id, bank)),
    effects: list(PLACEHOLDER_EFFECTS, (id) => effectThing(id, bank)),
    missiles: list(PLACEHOLDER_MISSILES, (id) => missileThing(id, bank)),
    web: true,
  });
  return { things, sprites: bank.sprites };
}
