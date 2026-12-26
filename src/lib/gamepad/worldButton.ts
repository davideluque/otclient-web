import { Container, Graphics, TextStyle, type Text } from 'pixi.js';
import { createWorldText } from '../render/worldText';
import { font } from '../ui/tokens';

const HEIGHT = 10, PADDING = 3;

/**
 * A small picture of a controller button on the map, at the monster or the
 * body that the button is about. It hangs on another part of the picture and
 * moves with it: `at` is its lower left corner there, or the `middle` of its lower edge.
 */
export function createWorldButton() {
  let button: Container | null = null, text: Text | null = null, back: Graphics | null = null, width = 0;
  function make(): Container {
    button = new Container();
    button.label = 'Controller button';
    back = new Graphics();
    text = createWorldText({ text: '', style: new TextStyle({ fontFamily: font.game, fontSize: 7, fontWeight: 'bold', fill: 0xf3e6c8 }) });
    text.anchor.set(0.5);
    text.y = -HEIGHT / 2;
    button.addChild(back, text);
    return button;
  }
  return {
    /** True when the picture changed. Without a parent, or a name of the button, nothing is shown. */
    show(parent: Container | null, name = '', at: { x: number; y: number; middle?: boolean } = { x: 0, y: 0 }): boolean {
      if (!parent || !name) {
        if (!button?.parent) return false;
        button.removeFromParent();
        return true;
      }
      // A creature that left the map took it along.
      const shown = button && !button.destroyed ? button : make();
      let changed = false;
      if (text!.text !== name) {
        text!.text = name;
        width = Math.max(HEIGHT, Math.ceil(text!.width) + 2 * PADDING);
        back!.clear().roundRect(-width / 2, -HEIGHT, width, HEIGHT, 2).fill({ color: 0x17110c, alpha: 0.9 })
          .roundRect(-width / 2 + 0.5, -HEIGHT + 0.5, width - 1, HEIGHT - 1, 2).stroke({ width: 1, color: 0xbfae8a });
        changed = true;
      }
      if (shown.parent !== parent) { parent.addChild(shown); changed = true; }
      const x = at.middle ? at.x : at.x + width / 2;
      if (shown.x !== x || shown.y !== at.y) { shown.position.set(x, at.y); changed = true; }
      return changed;
    },
    destroy(): void { if (button && !button.destroyed) button.destroy({ children: true }); button = null; },
  };
}
