import { Container, TextStyle, type Text } from 'pixi.js';
import type { ChatManager, SpeechBubble } from './ChatManager';
import { createWorldText, WORLD_TEXT, worldNameHeight } from '../render/worldText';
import { floorLayerOffset } from '../render/floorStack';
import { TILE_SIZE } from '../../constants';

// Classic Tibia on-screen text colors (OTClient statictext.cpp):
// players speak in yellow, monsters in orange.
const SAY_YELLOW = '#efef00';
const MONSTER_ORANGE = '#fe6500';

function makeStyle(fill: string): TextStyle {
  return new TextStyle({
    fontFamily: 'system-ui, sans-serif',
    fontSize: WORLD_TEXT.speech,
    fill,
    stroke: { color: '#000000', width: 3.6 },
    wordWrap: true,
    // One endless word must not make a texture larger than a TV can hold.
    breakWords: true,
    wordWrapWidth: 13.6 * WORLD_TEXT.speech, // About 27 letters.
    align: 'center',
  });
}

const PLAYER_STYLE = makeStyle(SAY_YELLOW);
const MONSTER_STYLE = makeStyle(MONSTER_ORANGE);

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
  ): void {
    chatManager.cleanupBubbles(now);
    const bubbles = chatManager.speechBubbles;

    // Remove excess sprites
    while (this.sprites.length > bubbles.length) {
      const removed = this.sprites.pop()!;
      this.container.removeChild(removed.text);
      removed.text.destroy();
    }

    // Add new sprites
    while (this.sprites.length < bubbles.length) {
      const text = createWorldText({ text: '', style: PLAYER_STYLE });
      // Bottom-center anchor: appended lines grow the text UPWARD from
      // its spot above the nameplate, the classic says-stack.
      text.anchor.set(0.5, 1);
      this.container.addChild(text);
      this.sprites.push({ text, bubble: bubbles[this.sprites.length] });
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
      const style = monster ? MONSTER_STYLE : PLAYER_STYLE;
      if (sprite.text.style !== style) sprite.text.style = style;
      // Slightly right of tile center, bottom edge just above the
      // name, whose own bottom edge is at tileY − 16.
      const offset = floorLayerOffset(bubble.z, playerZ);
      sprite.text.x = (bubble.x + offset.x + 0.5) * TILE_SIZE + 2;
      sprite.text.y = (bubble.y + offset.y) * TILE_SIZE - 16 - worldNameHeight();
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
