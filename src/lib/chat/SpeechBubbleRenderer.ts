import { Container, TextStyle, type Text } from 'pixi.js';
import type { ChatManager, SpeechBubble } from './ChatManager';
import { createWorldText, WORLD_TEXT, worldNameHeight, worldTextScale } from '../render/worldText';
import { BAR_TOP, nameBottom } from '../render/nameplate';
import { floorLayerOffset } from '../render/floorStack';
import { TILE_SIZE } from '../../constants';

// Classic Tibia on-screen text colors (OTClient statictext.cpp):
// players speak in yellow, monsters in orange.
const SAY_YELLOW = '#efef00';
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

interface BubbleSprite {
  text: Text;
  bubble: SpeechBubble;
}

/**
 * Renders speech text on the map, classic Tibia style: above the tile where it was said, also after the speaker walked on.
 */
export class SpeechBubbleRenderer {
  private container = new Container();
  private sprites: BubbleSprite[] = [];
  private playerStyle = makeStyle(SAY_YELLOW);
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
    const width = view ? Math.floor((view.right - view.left - 2) / worldTextScale() - STROKE) : WRAP_WIDTH;
    const wrap = Math.max(1, Math.min(WRAP_WIDTH, width));
    if (this.playerStyle.wordWrapWidth !== wrap) {
      this.playerStyle.wordWrapWidth = this.monsterStyle.wordWrapWidth = wrap;
    }

    // Update positions and text
    for (let i = 0; i < bubbles.length; i++) {
      const bubble = bubbles[i];
      const sprite = this.sprites[i];
      sprite.bubble = bubble;
      sprite.text.visible = isDrawn(bubble.z);
      if (!sprite.text.visible) continue;
      const { text, monster } = composeSpeech(bubble);
      sprite.text.text = text;
      // Only swap styles on an actual change — assignment dirties the
      // PIXI text layout even for the identical object, and this runs
      // every frame.
      const style = monster ? this.monsterStyle : this.playerStyle;
      if (sprite.text.style !== style) sprite.text.style = style;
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
      sprite.text.x = Math.max(view.left + half, Math.min(sprite.text.x, view.right - half));
      sprite.text.y = Math.max(sprite.text.y, view.top + sprite.text.height + 1);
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
