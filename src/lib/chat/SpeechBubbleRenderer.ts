import { CanvasTextMetrics, Container, TextStyle, type Text } from 'pixi.js';
import type { ChatManager, SpeechBubble } from './ChatManager';
import { createWorldText, WORLD_TEXT, worldNameHeight, worldTextCovered, worldTextScale } from '../render/worldText';
import { BAR_TOP, nameBottom } from '../render/nameplate';
import { floorLayerOffset } from '../render/floorStack';
import { TILE_SIZE } from '../../constants';

// Classic Tibia on-screen text colors (OTClient statictext.cpp):
// players speak in yellow, NPCs in light blue, monsters in orange.
const SAY_YELLOW = '#efef00';
const NPC_BLUE = '#5ff7f7';
const MONSTER_ORANGE = '#fe6500';

const WRAP_WIDTH = 20 * WORLD_TEXT.speech; // About 40 letters.
const STROKE = 3.6;

function makeStyle(fill: string): TextStyle {
  return new TextStyle({
    fontFamily: 'system-ui, sans-serif',
    fontSize: WORLD_TEXT.speech,
    fill,
    stroke: { color: '#000000', width: STROKE },
    wordWrap: true,
    // One endless word must not make a texture larger than a TV can hold.
    breakWords: true,
    wordWrapWidth: WRAP_WIDTH,
    align: 'center',
  });
}

/** On a phone, over a small world and with the chat below it, only the newest words and not more lines than this. */
const PHONE_LINES = 2;

interface View { left: number; right: number; top: number; bottom: number }

/**
 * On-screen text for one bubble, OTClient statictext format: player
 * speech reads "Name says:" (whispers:/yells:) with the message lines
 * below; monster sound is just the bare text.
 */
export function composeSpeech(bubble: SpeechBubble): { text: string; monster: boolean } {
  switch (bubble.messageType) {
    case 'whisper':
      return { text: `${bubble.senderName} whispers:\n${bubble.text}`, monster: false };
    case 'yell':
      return { text: `${bubble.senderName} yells:\n${bubble.text}`, monster: false };
    case 'monsterSay':
    case 'monsterYell':
      return { text: bubble.text, monster: true };
    default:
      return { text: `${bubble.senderName} says:\n${bubble.text}`, monster: false };
  }
}

/** The newest thing said, cut after the lines a phone has room for. */
function shorten(said: string, style: TextStyle): string {
  const newest = said.slice(said.lastIndexOf('\n') + 1), { lines } = CanvasTextMetrics.measureText(newest, style);
  if (lines.length <= PHONE_LINES) return newest;
  const kept = lines.slice(0, PHONE_LINES);
  let last = kept.pop()!.trimEnd();
  // A line that is full has no room for the dots.
  while (last && CanvasTextMetrics.measureText(last + '…', style).lines.length > 1) last = last.slice(0, -1);
  return [...kept, last + '…'].join('\n');
}

interface BubbleSprite {
  text: Text;
  bubble: SpeechBubble;
  /** What was shortened last, and at which width, so that it is measured once. */
  said?: string;
  short?: string;
}

/**
 * Renders speech text on the map, classic Tibia style: above the tile where it was said, also after the speaker walked on.
 */
export class SpeechBubbleRenderer {
  private container = new Container();
  private sprites: BubbleSprite[] = [];
  private playerStyle = makeStyle(SAY_YELLOW);
  private npcStyle = makeStyle(NPC_BLUE);
  private monsterStyle = makeStyle(MONSTER_ORANGE);

  getContainer(): Container {
    return this.container;
  }

  /**
   * Update speech bubbles from ChatManager state, in world pixels seen from floor `playerZ`.
   * Words on a floor that is not drawn, such as the surface from a cave, are hidden.
   * Call each frame.
   */
  update(
    chatManager: ChatManager,
    playerZ: number,
    isDrawn: (z: number) => boolean,
    now: number,
    view?: View,
  ): void {
    chatManager.cleanupBubbles(now);
    const bubbles = chatManager.speechBubbles;

    // Remove excess sprites
    while (this.sprites.length > bubbles.length) {
      const removed = this.sprites.pop()!;
      this.container.removeChild(removed.text);
      removed.text.destroy();
    }

    if (!bubbles.length) return;

    // Add new sprites
    while (this.sprites.length < bubbles.length) {
      const text = createWorldText({ text: '', style: this.playerStyle });
      // Bottom-center anchor: appended lines grow the text UPWARD from
      // its spot above the nameplate, the classic says-stack.
      text.anchor.set(0.5, 1);
      this.container.addChild(text);
      this.sprites.push({ text, bubble: bubbles[this.sprites.length] });
    }

    // Wrap in text units, leaving room for the outline and pixel rounding.
    const covered = worldTextCovered(), taken: View[] = [];
    const width = view ? Math.floor((view.right - view.left - covered.left - 2) / worldTextScale() - STROKE) : WRAP_WIDTH;
    const wrap = Math.max(1, Math.min(WRAP_WIDTH, width));
    if (this.playerStyle.wordWrapWidth !== wrap) {
      this.playerStyle.wordWrapWidth = this.npcStyle.wordWrapWidth = this.monsterStyle.wordWrapWidth = wrap;
    }

    // Update positions and text, the newest first: on a phone it stays where two would lie on each other.
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const bubble = bubbles[i];
      const sprite = this.sprites[i];
      sprite.bubble = bubble;
      sprite.text.visible = isDrawn(bubble.z);
      if (!sprite.text.visible) continue;
      const { text, monster } = composeSpeech(bubble);
      // Only swap styles on an actual change — assignment dirties the
      // PIXI text layout even for the identical object, and this runs
      // every frame.
      const style = bubble.fromNpc ? this.npcStyle : monster ? this.monsterStyle : this.playerStyle;
      if (sprite.text.style !== style) sprite.text.style = style;
      if (covered.top && sprite.said !== wrap + text) {
        sprite.said = wrap + text;
        sprite.short = composeSpeech({ ...bubble, text: shorten(bubble.text, style) }).text;
      }
      sprite.text.text = covered.top ? sprite.short! : text;
      // Slightly right of tile center, bottom edge just above the name.
      const offset = floorLayerOffset(bubble.z, playerZ);
      const x = (bubble.x + offset.x) * TILE_SIZE, y = (bubble.y + offset.y) * TILE_SIZE;
      sprite.text.x = x + TILE_SIZE / 2 + 2;
      sprite.text.y = y + BAR_TOP + nameBottom(!!bubble.fromNpc) - worldNameHeight();
      if (!view) continue;
      // Don't pin words from tiles that have scrolled out of sight to the edge.
      if (x + TILE_SIZE <= view.left || x >= view.right || y + TILE_SIZE <= view.top || y >= view.bottom) {
        sprite.text.visible = false;
        continue;
      }
      const half = sprite.text.width / 2 + 1;
      sprite.text.x = Math.max(view.left + covered.left + half, Math.min(sprite.text.x, view.right - half));
      sprite.text.y = Math.max(sprite.text.y, view.top + covered.top + sprite.text.height + 1);
      if (!covered.top) continue;
      const place = { left: sprite.text.x - half, right: sprite.text.x + half, top: sprite.text.y - sprite.text.height, bottom: sprite.text.y };
      if (taken.some(other => other.left < place.right && place.left < other.right && other.top < place.bottom && place.top < other.bottom)) sprite.text.visible = false;
      else taken.push(place);
    }
  }

  destroy(): void {
    for (const s of this.sprites) {
      s.text.destroy();
    }
    this.sprites = [];
    this.container.destroy({ children: true });
  }
}
