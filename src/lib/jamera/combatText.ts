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

interface Rect { x: number; y: number; width: number; height: number }

/** Sideways distance from the middle of the tile: beside the body, not over it. */
const SIDE_PX = TILE_SIZE / 2;
/** Where a number starts: by the feet, so that at its highest it is still under the name above. */
const START_PX = TILE_SIZE - 2;

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** More lines than this below its creature a number would say nothing any more. */
const MAX_LINES = 4;
/** World pixels that the picture shows. */
export interface View { left: number; right: number; bottom: number }

/** The side of its tile, 1 (right) or -1 (left), and how much lower than usual a number starts. */
interface Place { side: 1 | -1; drop: number }

/**
 * Where a new number goes: first where more of it stays in `view`, then not more than two lines lower than usual, then where it covers less of the names around it on its way up, then as high as it can.
 * Where both sides are full it covers the numbers there, as the newest one. `others` are the numbers there now. All rise equally fast, so what is apart now stays apart.
 */
export function textPlace(centerX: number, tileY: number, width: number, height: number, names: readonly Rect[],
  others: readonly Rect[] = [], risen = 0, view: View = { left: -Infinity, right: Infinity, bottom: Infinity }): Place {
  const look = (side: 1 | -1) => {
    const x = centerX + (side > 0 ? SIDE_PX : -SIDE_PX - width), top = tileY + START_PX - height;
    let drop = 0, full = false;
    for (;;) {
      const y = top - risen + drop;
      // The least that is shared counts as nothing: these are fractions of a pixel.
      const under = others.filter(other => overlap({ x, y, width, height }, other) > .01).map(other => other.y + other.height);
      if (!under.length) break;
      drop += Math.min(...under) - y;
      if (drop > MAX_LINES * height + .01 || top + drop + height > view.bottom) { drop = 0; full = true; break; }
    }
    const way = { x, y: top + drop - TEXT_RISE_PX, width, height: height + TEXT_RISE_PX };
    return { side, drop, order: [
      Math.max(0, view.left - x) + Math.max(0, x + width - view.right),
      Number(full),
      Number(drop > 2 * height + .01),
      names.reduce((sum, name) => sum + overlap(way, name), 0),
      drop,
    ] };
  };
  const right = look(1), left = look(-1);
  const first = right.order.findIndex((value, i) => value !== left.order[i]);
  const { side, drop } = first >= 0 && left.order[first] < right.order[first] ? left : right;
  return { side, drop };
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
  // Decided once per number, so that it never jumps.
  private places = new WeakMap<object, Place & { width: number; height: number }>();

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
    view?: View): void {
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
    const spot = (entry: typeof texts[number], { side, drop }: Place) => ({
      x: (entry.x + 0.5) * TILE_SIZE + side * SIDE_PX,
      y: entry.y * TILE_SIZE + START_PX + drop - textMotionAt(now, entry.startedAt).rise,
    });
    for (let i = 0; i < texts.length; i++) {
      const entry = texts[i];
      const sprite = this.sprites[i];
      sprite.text = entry.text;
      const style = this.styleFor(entry.color);
      if (sprite.style !== style) sprite.style = style;
      const { rise, alpha } = textMotionAt(now, entry.startedAt);
      let place = this.places.get(entry);
      if (!place) {
        names ??= Array.from(plates, plateRect);
        const { width, height } = sprite;
        const others = texts.flatMap(other => {
          const theirs = this.places.get(other);
          if (!theirs) return [];
          const { x, y } = spot(other, theirs);
          return [{ x: theirs.side > 0 ? x : x - theirs.width, y: y - theirs.height, width: theirs.width, height: theirs.height }];
        });
        place = { ...textPlace((entry.x + 0.5) * TILE_SIZE, entry.y * TILE_SIZE, width, height, names, others, rise, view), width, height };
        this.places.set(entry, place);
      }
      sprite.anchor.set(place.side > 0 ? 0 : 1, 1);
      const { x, y } = spot(entry, place);
      sprite.position.set(x, y);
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
