import { Container, TextStyle, type Text } from 'pixi.js';
import { tibiaColorToHex } from '../lighting';
import { createWorldText, WORLD_TEXT } from '../render/worldText';
import { ANIMATED_TEXT_TTL_MS } from '../GameWorld';
import type { GameWorld } from '../GameWorld';
import { TILE_SIZE } from '../../constants';

/** Total upward drift over a text's ANIMATED_TEXT_TTL_MS life. */
export const TEXT_RISE_PX = 22;
/** Fraction of the life after which the fade-out runs. */
const FADE_START = 0.75;

/**
 * Deterministic per-text x-jitter in [-6, +6] px so simultaneous hits
 * don't stack into one unreadable column. Derived from the start stamp
 * instead of Math.random so every repaint of the same frame lands the
 * text in the same place — and GameWorld stays free of cosmetic state.
 */
export function textJitterPx(startedAt: number): number {
  // floor before shifting: performance.now() is fractional, and the
  // raw modulo would leak up to +6.99 past the intended +6 edge.
  return Math.floor(startedAt % 13) - 6;
}

interface Rect { x: number; y: number; width: number; height: number }

/** Sideways distance from the middle of the tile: beside the body, not over it. */
const SIDE_PX = TILE_SIZE / 2;
/** Where a number starts: by the feet, so that at its highest it is still under the name above. */
const START_PX = TILE_SIZE - 2;

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Jitter only outwards, away from the body. */
const sidePx = (startedAt: number): number => SIDE_PX + (textJitterPx(startedAt) + 6) / 2;

/**
 * The side of its tile, 1 (right) or -1 (left), for a number that keeps `gap`
 * from the middle of the tile: first where more of it stays in `view` (world
 * pixels), then where it covers less of the names around it on its way up.
 */
export function textSide(centerX: number, tileY: number, gap: number, width: number, height: number,
  names: readonly Rect[], view: { left: number; right: number } = { left: -Infinity, right: Infinity }): 1 | -1 {
  const way = (side: number): Rect => ({
    x: centerX + (side > 0 ? gap : -gap - width), y: tileY + START_PX - TEXT_RISE_PX - height, width, height: height + TEXT_RISE_PX,
  });
  const outside = ({ x }: Rect): number => Math.max(0, view.left - x) + Math.max(0, x + width - view.right);
  const covered = (rect: Rect): number => names.reduce((sum, name) => sum + overlap(rect, name), 0);
  const right = way(1), left = way(-1);
  const further = outside(left) - outside(right);
  return further < 0 || further === 0 && covered(left) < covered(right) ? -1 : 1;
}

/** Rise/alpha of a text at `now`: climbs linearly, fades near the end. */
export function textMotionAt(now: number, startedAt: number): { rise: number; alpha: number } {
  const life = Math.min(1, Math.max(0, (now - startedAt) / ANIMATED_TEXT_TTL_MS));
  const alpha = life <= FADE_START ? 1 : (1 - life) / (1 - FADE_START);
  return { rise: TEXT_RISE_PX * life, alpha };
}

function plateRect({ container }: { readonly container: Container }): Rect {
  const { x, y, width, height } = container.getLocalBounds();
  return { x: container.x + x, y: container.y + y, width, height };
}

/**
 * Renders the floating combat numbers (0x84 animated text) beside what
 * they are about, clear of creature names: colored digits that drift upward and fade
 * out. Same index-pooling approach as SpeechBubbleRenderer — Text
 * objects are reused across frames, only their fields update.
 */
export class CombatTextRenderer {
  private container = new Container();
  private sprites: Text[] = [];
  // One shared style per palette color (216 max): swapping a Text's
  // style dirties its layout even for an identical object, so entries
  // reuse these by reference and only reassign on an actual change.
  private styles = new Map<number, TextStyle>();
  // Decided once per number, so that it never jumps to the other side.
  private sides = new WeakMap<object, 1 | -1>();

  getContainer(): Container {
    return this.container;
  }

  private styleFor(color: number): TextStyle {
    let style = this.styles.get(color);
    if (!style) {
      style = new TextStyle({
        fontFamily: 'system-ui, sans-serif',
        fontSize: WORLD_TEXT.damage,
        fontWeight: 'bold',
        fill: tibiaColorToHex(color),
        stroke: { color: '#000000', width: 4 },
      });
      this.styles.set(color, style);
    }
    return style;
  }

  /**
   * Repaint from `world.animatedTexts` (the caller prunes first). The
   * container lives in world-pixel space, like the effects layer and the
   * name plates of this floor, which must stand where this frame shows them.
   */
  update(world: GameWorld, now: number, plates: Iterable<{ readonly container: Container }> = [],
    view?: { left: number; right: number }): void {
    const texts = world.animatedTexts.filter((t) => t.z === world.playerZ);

    while (this.sprites.length > texts.length) {
      const removed = this.sprites.pop()!;
      this.container.removeChild(removed);
      removed.destroy();
    }
    while (this.sprites.length < texts.length) {
      const text = createWorldText({ text: '' });
      this.container.addChild(text);
      this.sprites.push(text);
    }

    // Measured only when a number starts, once for all that start together.
    let names: Rect[] | undefined;
    for (let i = 0; i < texts.length; i++) {
      const entry = texts[i];
      const sprite = this.sprites[i];
      sprite.text = entry.text;
      const style = this.styleFor(entry.color);
      if (sprite.style !== style) sprite.style = style;
      const { rise, alpha } = textMotionAt(now, entry.startedAt);
      const centerX = (entry.x + 0.5) * TILE_SIZE;
      let side = this.sides.get(entry);
      if (!side) {
        names ??= Array.from(plates, plateRect);
        side = textSide(centerX, entry.y * TILE_SIZE, sidePx(entry.startedAt), sprite.width, sprite.height, names, view);
        this.sides.set(entry, side);
      }
      sprite.anchor.set(side > 0 ? 0 : 1, 1);
      sprite.x = centerX + side * sidePx(entry.startedAt);
      sprite.y = entry.y * TILE_SIZE + START_PX - rise;
      sprite.alpha = alpha;
    }
  }

  destroy(): void {
    for (const s of this.sprites) {
      s.destroy();
    }
    this.sprites = [];
    this.container.destroy({ children: true });
  }
}
