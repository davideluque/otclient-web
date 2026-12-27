import { ParseError } from './parseError';
import { BinaryReader } from './BinaryReader';

// --- Enums & constants ---

export const ThingCategory = {
  Item: 0,
  Creature: 1,
  Effect: 2,
  Missile: 3,
} as const;

export type ThingCategory = (typeof ThingCategory)[keyof typeof ThingCategory];

export const ITEM_ID_OFFSET = 100;

export const DatAttr = {
  Ground: 0,
  GroundBorder: 1,
  OnBottom: 2,
  OnTop: 3,
  Container: 4,
  Stackable: 5,
  ForceUse: 6,
  MultiUse: 7,
  Writable: 8,
  WritableOnce: 9,
  FluidContainer: 10,
  Splash: 11,
  NotWalkable: 12,
  NotMoveable: 13,
  BlockProjectile: 14,
  NotPathable: 15,
  Pickupable: 16,
  Hangable: 17,
  HookSouth: 18,
  HookEast: 19,
  Rotatable: 20,
  Light: 21,
  DontHide: 22,
  Translucent: 23,
  Displacement: 24,
  Elevation: 25,
  LyingCorpse: 26,
  AnimateAlways: 27,
  MinimapColor: 28,
  LensHelp: 29,
  FullGround: 30,
  Look: 31,
  Cloth: 32,
  Market: 33,
  // 34-37 came after 8.60; only our own converted sets use them.
  Usable: 34,
  Wrapable: 35,
  Unwrapable: 36,
  TopEffect: 37,
  /** Attribute terminator byte */
  Last: 0xff,
} as const;

export type DatAttr = (typeof DatAttr)[keyof typeof DatAttr];

// --- Per-version attribute tables ---
//
// The parser works on canonical DatAttr ids (the 8.6 table above, which is
// OTClient's native order). Each client version stores its attribute bytes
// differently; `datAttrRemap(version)` maps a file byte to a canonical id,
// mirroring OTClient's ThingType::unserialize version switch.
//
// 7.6 vs 8.6 differences (what is verified vs recalled is marked):
//  - 7.55-7.72 (incl. 7.6): VERIFIED against the real 7.6 Tibia.dat in this
//    project: every byte 0..30 parses with the 8.6 layout and data sizes
//    (data attrs: 0, 8, 9, 21, 24, 25, 28, 29). The only semantic difference
//    (OTClient comment: "attribute 23 was added for FloorChange") is that
//    byte 23 means FloorChange there instead of Translucent. It carries no
//    payload either way, nothing reads it today, and it is stored under key
//    23, so the remap is the identity and 7.6 results are unchanged.
//  - 7.80-8.54: OTClient shifts bytes >= 8 by one (byte 8 = Chargeable).
//    Not supported until a real dat from that range can verify it.
//  - 8.60-9.x: native table, identity. (10.10+ would insert NoMoveAnimation
//    at 16 and shift everything above; not supported here.)
//  - Sprite groups: 7.55+ has numPatternZ. Original 8.60 files have U16 sprite
//    ids and no frame groups. Sets made by our converter from newer content
//    have U32 ids, frame groups and animation timing: see parseThings().

/** Default version: current (7.6) behaviour. */
export const DEFAULT_DAT_VERSION = 760;

export type DatAttrRemap = (fileAttr: number) => number;

const identityRemap: DatAttrRemap = (attr) => attr;

export function datAttrRemap(version: number): DatAttrRemap {
  if (version >= 860) return identityRemap;
  if (version >= 780) throw new Error(`Unsupported .dat version ${version}: only 7.55-7.79 and 8.60+ are supported`);
  // 7.55-7.72 (and 7.6): see table notes above; identity on the byte value.
  return identityRemap;
}

// --- Data types ---

export interface Light {
  intensity: number;
  color: number;
}

export interface MarketData {
  category: number;
  tradeAs: number;
  showAs: number;
  name: string;
  restrictVocation: number;
  requiredLevel: number;
}

export interface FrameGroup {
  width: number;
  height: number;
  exactSize: number;
  layers: number;
  numPatternX: number;
  numPatternY: number;
  numPatternZ: number;
  animationPhases: number;
  spriteIds: number[];
  /** Timing data; only in files with enhanced animations. */
  animation?: AnimationTiming;
}

export interface AnimationTiming {
  /** Each instance runs on its own clock instead of a shared one. */
  async: boolean;
  /** 0 loops forever, -1 plays back and forth, else the number of runs. */
  loopCount: number;
  /** First phase, or -1 for a random one. */
  startPhase: number;
  /** Shortest and longest time each phase shows, in ms. */
  durations: Array<{ min: number; max: number }>;
}

/** Layout options a .dat does not declare itself. */
interface DatFormat {
  /** 4-byte sprite ids (OTClient GameSpritesU32). */
  spritesU32: boolean;
  /** Creatures store idle and walking groups (GameIdleAnimations). */
  frameGroups: boolean;
  /** Animated groups store timing data (GameEnhancedAnimations). */
  enhancedAnimations: boolean;
}

const CLASSIC_FORMAT: DatFormat = { spritesU32: false, frameGroups: false, enhancedAnimations: false };
const WEB_FORMAT: DatFormat = { spritesU32: true, frameGroups: true, enhancedAnimations: true };

export interface ThingType {
  id: number;
  category: ThingCategory;
  /** Pools and vials: the place in the picture for each fluid the server can send. */
  fluidPatterns?: readonly number[];
  attrs: Map<number, boolean | number | Light | MarketData | { x: number; y: number }>;
  /** The standing pose where the file has separate idle and walking groups. */
  frameGroup: FrameGroup;
  /** Walking poses, every phase being a step. Absent when frameGroup holds both. */
  walkGroup?: FrameGroup;
}

export interface DatFile {
  signature: number;
  itemCount: number;
  creatureCount: number;
  effectCount: number;
  missileCount: number;
  items: ThingType[];
  creatures: ThingType[];
  effects: ThingType[];
  missiles: ThingType[];
}

// --- Parser ---

function parseAttrs(reader: BinaryReader, remap: DatAttrRemap, strict: boolean): ThingType['attrs'] {
  const attrs = new Map<number, boolean | number | Light | MarketData | { x: number; y: number }>();

  while (true) {
    const rawAttr = reader.getU8();
    if (rawAttr === DatAttr.Last) break;
    const attrId = remap(rawAttr);

    switch (attrId) {
      case DatAttr.Ground:
        attrs.set(DatAttr.Ground, reader.getU16()); // ground speed
        break;
      case DatAttr.Writable:
      case DatAttr.WritableOnce:
        attrs.set(attrId, reader.getU16()); // max text length
        break;
      case DatAttr.Light:
        attrs.set(DatAttr.Light, {
          intensity: reader.getU16(),
          color: reader.getU16(),
        });
        break;
      case DatAttr.Displacement:
        attrs.set(DatAttr.Displacement, {
          x: reader.getU16(),
          y: reader.getU16(),
        });
        break;
      case DatAttr.Elevation:
        attrs.set(DatAttr.Elevation, reader.getU16());
        break;
      case DatAttr.MinimapColor:
        attrs.set(DatAttr.MinimapColor, reader.getU16());
        break;
      case DatAttr.LensHelp:
        attrs.set(DatAttr.LensHelp, reader.getU16());
        break;
      case DatAttr.Cloth:
        attrs.set(DatAttr.Cloth, reader.getU16());
        break;
      case DatAttr.Usable:
        // 7.6 has no byte 34; keep reading one the way it always was.
        attrs.set(DatAttr.Usable, strict ? reader.getU16() : true);
        break;
      case DatAttr.Market: {
        const market: MarketData = {
          category: reader.getU16(),
          tradeAs: reader.getU16(),
          showAs: reader.getU16(),
          name: reader.getString(),
          restrictVocation: reader.getU16(),
          requiredLevel: reader.getU16(),
        };
        attrs.set(DatAttr.Market, market);
        break;
      }
      default:
        if (strict && attrId > DatAttr.TopEffect) throw new ParseError(`unknown attribute ${rawAttr}`);
        // Boolean flag — no extra data
        attrs.set(attrId, true);
        break;
    }
  }

  return attrs;
}

function parseAnimation(reader: BinaryReader, phases: number): AnimationTiming {
  const async = reader.getU8() === 0;
  const loopCount = reader.getU32() | 0;
  const startPhase = (reader.getU8() << 24) >> 24;
  if (startPhase < -1 || startPhase >= phases) throw new ParseError(`invalid animation start phase ${startPhase}`);
  const durations = new Array<{ min: number; max: number }>(phases);
  for (let i = 0; i < phases; i++) durations[i] = { min: reader.getU32(), max: reader.getU32() };
  return { async, loopCount, startPhase, durations };
}

function parseFrameGroup(reader: BinaryReader, format: DatFormat): FrameGroup {
  const width = reader.getU8();
  const height = reader.getU8();

  let exactSize = 32;
  if (width > 1 || height > 1) {
    exactSize = Math.min(reader.getU8(), Math.max(width * 32, height * 32));
  }

  const layers = reader.getU8();
  const numPatternX = reader.getU8();
  const numPatternY = reader.getU8();
  const numPatternZ = reader.getU8(); // 7.6 is >= 755, so this exists
  const animationPhases = reader.getU8();

  const totalSprites = width * height * layers * numPatternX * numPatternY * numPatternZ * animationPhases;
  if (totalSprites === 0) {
    throw new ParseError('Invalid DAT frame group: dimensions and pattern counts must be positive');
  }
  const animation = format.enhancedAnimations && animationPhases > 1
    ? parseAnimation(reader, animationPhases)
    : undefined;
  if (totalSprites > (reader.length - reader.position) / (format.spritesU32 ? 4 : 2)) {
    throw new ParseError('Truncated DAT frame group: sprite count exceeds remaining data');
  }
  const spriteIds: number[] = new Array(totalSprites);
  for (let i = 0; i < totalSprites; i++) {
    spriteIds[i] = format.spritesU32 ? reader.getU32() : reader.getU16();
  }

  const group: FrameGroup = {
    width, height, exactSize, layers, numPatternX, numPatternY, numPatternZ, animationPhases, spriteIds,
  };
  if (animation) group.animation = animation;
  return group;
}

const IDLE_GROUP = 0;
const WALK_GROUP = 1;

/** A creature's idle and/or walking group, in either order. */
function parseCreatureGroups(reader: BinaryReader, format: DatFormat): Pick<ThingType, 'frameGroup' | 'walkGroup'> {
  const count = reader.getU8();
  if (count !== 1 && count !== 2) throw new ParseError(`invalid frame group count ${count}`);
  let idle: FrameGroup | undefined;
  let walk: FrameGroup | undefined;
  for (let i = 0; i < count; i++) {
    const type = reader.getU8();
    if (type !== IDLE_GROUP && type !== WALK_GROUP) throw new ParseError(`invalid frame group type ${type}`);
    const group = parseFrameGroup(reader, format);
    if (type === IDLE_GROUP) idle = group;
    else walk = group;
  }
  if (idle && walk) return { frameGroup: idle, walkGroup: walk };
  const only = idle ?? walk;
  if (!only || count !== 1) throw new ParseError('duplicate frame group type');
  return { frameGroup: only };
}

function parseHeader(reader: BinaryReader) {
  const signature = reader.getU32();
  const itemCount = reader.getU16();
  const creatureCount = reader.getU16();
  const effectCount = reader.getU16();
  const missileCount = reader.getU16();
  if (itemCount - ITEM_ID_OFFSET + 1 < 0) throw new ParseError(`Invalid DAT maximum item ID: ${itemCount}`);
  return { signature, itemCount, creatureCount, effectCount, missileCount };
}

export function parseDat(buffer: ArrayBuffer, version: number = DEFAULT_DAT_VERSION): DatFile {
  return parseThingFile(new BinaryReader(buffer), datAttrRemap(version), CLASSIC_FORMAT, false);
}

/**
 * Parse the things file of an `otc-web-1` asset set (docs/assets-860.md):
 * the 8.60 attributes with 4-byte sprite ids, creature frame groups and
 * animation timing. Written by our own converter, so anything unknown or
 * left over means a damaged or mismatched file.
 */
export function parseThings(buffer: ArrayBuffer): DatFile {
  const reader = new BinaryReader(buffer);
  const dat = parseThingFile(reader, identityRemap, WEB_FORMAT, true);
  if (reader.position !== reader.length) {
    throw new ParseError(`${reader.length - reader.position} bytes left after the last missile`);
  }
  return dat;
}

function parseThingFile(reader: BinaryReader, remap: DatAttrRemap, format: DatFormat, strict: boolean): DatFile {
  const header = parseHeader(reader);
  const section = (count: number, category: ThingCategory, startId: number): ThingType[] => {
    const things: ThingType[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const attrs = parseAttrs(reader, remap, strict);
      if (format.frameGroups && category === ThingCategory.Creature) {
        things[i] = { id: startId + i, category, attrs, ...parseCreatureGroups(reader, format) };
      } else {
        things[i] = { id: startId + i, category, attrs, frameGroup: parseFrameGroup(reader, format) };
      }
    }
    return things;
  };
  // Item IDs start at 100, others at 1
  const items = section(header.itemCount - ITEM_ID_OFFSET + 1, ThingCategory.Item, ITEM_ID_OFFSET);
  const creatures = section(header.creatureCount, ThingCategory.Creature, 1);
  const effects = section(header.effectCount, ThingCategory.Effect, 1);
  const missiles = section(header.missileCount, ThingCategory.Missile, 1);
  return { ...header, items, creatures, effects, missiles };
}
