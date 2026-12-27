import { Container, Graphics, TextStyle, type Text } from 'pixi.js';
import { createWorldText, WORLD_TEXT, worldTextScale } from '../render/worldText';
import { font } from '../ui/tokens';

/** In units of the interface, like the name beside it (worldText.ts). */
const HEIGHT = 24, PADDING = 6;

/** Where in its parent the upper edge of the picture is, and its right end or its middle. */
export type ButtonPlace = { y: number } & ({ right: number } | { middle: number });

/** A small picture of a controller button in the game world. It hangs on another part of that world and moves with it. */
export function createWorldButton() {
  let button: Container | null = null, text: Text, back: Graphics;
  let drawn = '', scale = 0, width = 0;
  function make(): Container {
    button = new Container();
    button.label = 'Controller button';
    button.measurable = false; // A name plate stays as large as it was: the damage numbers keep clear of it.
    back = new Graphics();
    text = createWorldText({ text: '', style: new TextStyle({ fontFamily: font.game, fontSize: WORLD_TEXT.name, fontWeight: 'bold', fill: 0xefe6d2 }) });
    text.anchor.set(0.5);
    back.roundPixels = true;
    button.addChild(back, text);
    drawn = '';
    return button;
  }
  return {
    /** Called every frame; touches the picture only where something changed. */
    show(parent: Container | null, name = '', at: ButtonPlace = { middle: 0, y: 0 }): void {
      if (!parent || !name) {
        // Taking it off its parent would make Pixi build the draw list of the whole map again.
        if (button && !button.destroyed) button.alpha = 0;
        return;
      }
      // A creature that left the map took the picture along.
      const shown = button && !button.destroyed ? button : make();
      if (drawn !== name || scale !== worldTextScale()) {
        text.text = drawn = name;
        scale = worldTextScale();
        const height = HEIGHT * scale, edge = 1.5 * scale;
        width = Math.max(height, text.width + 2 * PADDING * scale);
        back.clear().roundRect(0, 0, width, height, 4 * scale).fill(0x8d7a5a)
          .roundRect(edge, edge, width - 2 * edge, height - 2 * edge, 3 * scale).fill(0x120c08);
        text.position.set(width / 2, height / 2);
      }
      if (shown.parent !== parent) parent.addChild(shown);
      shown.position.set('right' in at ? at.right - width : at.middle - width / 2, at.y);
      shown.alpha = 1;
    },
    destroy(): void { if (button && !button.destroyed) button.destroy({ children: true }); },
  };
}
