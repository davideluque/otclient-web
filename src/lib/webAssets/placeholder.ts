// What an id outside the asset set looks like: a grey box with a question mark.

import { BufferImageSource, Texture } from 'pixi.js';
import { debugConsole } from '../debugConsole';
import { recordMissingPicture } from '../diagnostics';
import { ThingCategory, type ThingType } from '../dat';

/** Sprite id of the placeholder; no set has this many sprites. */
export const MISSING_SPRITE = 0xffffffff;

const SIZE = 32;
const MARK = ['.###.', '#...#', '....#', '..##.', '..#..', '.....', '..#..'];

let pixels: Uint8Array | null = null;
let texture: Texture | null = null;

/** 32x32 RGBA. */
export function missingPixels(): Uint8Array {
  if (pixels) return pixels;
  pixels = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if (x < 4 || x > 27 || y < 4 || y > 27) continue;
    const edge = x === 4 || x === 27 || y === 4 || y === 27;
    const mark = MARK[Math.floor((y - 6) / 3)]?.[Math.floor((x - 9) / 3)] === '#';
    const level = mark ? 235 : edge ? 50 : 120;
    pixels.set([level, level, level, 255], (y * SIZE + x) * 4);
  }
  return pixels;
}

/** Lives as long as the page. */
export function missingTexture(): Texture {
  texture ??= new Texture({
    source: new BufferImageSource({
      resource: missingPixels(), width: SIZE, height: SIZE, format: 'rgba8unorm',
      alphaMode: 'premultiply-alpha-on-upload', scaleMode: 'nearest',
    }),
  });
  return texture;
}

const KINDS = {
  [ThingCategory.Item]: 'item',
  [ThingCategory.Creature]: 'creature',
  [ThingCategory.Effect]: 'effect',
  [ThingCategory.Missile]: 'missile',
} as const;

/**
 * Things by id. `get` answers with a placeholder for a real id the set does
 * not have, so everything that draws a thing shows it without a special case.
 * It has no attributes: to the game logic it is as unknown as before.
 */
export class ThingIndex extends Map<number, ThingType> {
  private readonly missing: ThingType;
  /** Asked for without having a picture: each one is noted once. */
  private readonly noted = new Set<number>();

  constructor(things: readonly ThingType[], category: ThingCategory) {
    super();
    for (const thing of things) this.set(thing.id, thing);
    this.missing = {
      id: 0, category, attrs: new Map(),
      frameGroup: {
        width: 1, height: 1, exactSize: SIZE, layers: 1,
        numPatternX: 1, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [MISSING_SPRITE],
      },
    };
  }

  get(id: number): ThingType | undefined {
    const thing = super.get(id);
    if (thing || !(id > 0)) return thing;
    if (!this.noted.has(id)) {
      this.noted.add(id);
      const kind = KINDS[this.missing.category];
      recordMissingPicture(kind, id);
      debugConsole?.warn(`No picture for ${kind} ${id}`);
    }
    return this.missing;
  }
}
