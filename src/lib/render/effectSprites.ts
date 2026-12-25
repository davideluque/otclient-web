import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { TILE_SIZE } from '../../constants';

/**
 * Magic effects, shots and attack squares. In a fight they change with every
 * frame, so they have a draw list of their own: on the list of the world each
 * change would cost a new list of every tile as well. Sprites are kept and
 * used again, and one that shows nothing holds no picture.
 */
export class EffectSprites {
  readonly container = new Container({ isRenderGroup: true });
  private readonly sprites = new Container<Sprite>();
  private readonly squares = new Container<Graphics>();
  private readonly squareColors = new WeakMap<Graphics, number>();
  private usedSprites = 0;
  private usedSquares = 0;

  constructor() {
    this.container.addChild(this.sprites, this.squares);
  }

  /** Starts a frame; what it does not add again disappears with `end`. */
  begin(): void {
    this.usedSprites = this.usedSquares = 0;
  }

  /** Later ones are drawn over earlier ones. */
  sprite(texture: Texture, x: number, y: number): void {
    const sprite = this.sprites.children[this.usedSprites++] ?? this.sprites.addChild(new Sprite());
    sprite.texture = texture;
    sprite.position.set(x, y);
    sprite.visible = true;
  }

  /** The outline of a tile, above all sprites. */
  square(color: number, x: number, y: number): void {
    const square = this.squares.children[this.usedSquares++] ?? this.squares.addChild(new Graphics());
    if (this.squareColors.get(square) !== color) {
      square.clear().rect(1, 1, TILE_SIZE - 2, TILE_SIZE - 2).stroke({ color, width: 2 });
      this.squareColors.set(square, color);
    }
    square.position.set(x, y);
    square.visible = true;
  }

  end(): void {
    for (const sprite of this.sprites.children.slice(this.usedSprites)) {
      sprite.visible = false;
      sprite.texture = Texture.EMPTY;
    }
    for (const square of this.squares.children.slice(this.usedSquares)) square.visible = false;
  }

  visitTextures(use: (texture: Texture) => void): void {
    for (const sprite of this.sprites.children) if (sprite.visible) use(sprite.texture);
  }

  /** The container of the sprites, for `refreshSprites`. */
  get spriteParent(): Container {
    return this.sprites;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
