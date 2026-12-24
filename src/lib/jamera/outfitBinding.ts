import type { GameClient } from '../net/common/GameClient';
import type { PlayerOutfit } from '../net/common/types';
import type { SpriteAtlas } from '../spriteAtlas';
import { extractSpritePixels } from '../outfitTint';
import { openOutfitPane, type OutfitPaneOptions } from '../outfitPane';
import { Direction } from '../player';
import { paintPose, planPose, type CellReader } from '../webAssets/creaturePoses';

/** The outfit without the empty space around it, for a small picture. */
export function drawPortrait(canvas: HTMLCanvasElement, outfit: PlayerOutfit, atlas: SpriteAtlas): void {
  // Reading a canvas back stops the game until the graphics chip has finished
  // everything before it. This one never goes there.
  const whole = document.createElement('canvas');
  const context = whole.getContext('2d', { willReadFrequently: true });
  paintLook(whole, outfit, Direction.South, atlas, () => {
    const { width, height } = whole;
    if (!context || !width || !height) return;
    const { data } = context.getImageData(0, 0, width, height);
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < 0) return;
    const figure = context.getImageData(left, top, right - left + 1, bottom - top + 1);
    canvas.width = figure.width;
    canvas.height = figure.height;
    canvas.getContext('2d')?.putImageData(figure, 0, 0);
    canvas.style.display = 'block';
  });
}

function paintLook(canvas: HTMLCanvasElement, look: PlayerOutfit, direction: Direction, atlas: SpriteAtlas | null, painted?: () => void): boolean {
  if (atlas?.stream) return atlas.stream.paintCreature(canvas, look, direction, painted);
  const plan = atlas && planPose(look, direction, 0, atlas.creatureIndex);
  if (!plan || !plan.sprites.length) return false;
  const read: CellReader = (cells, width, height) => {
    const out = new Uint8Array(width * height * 4);
    for (const { sprite, x, y } of cells) {
      const pixels = extractSpritePixels(atlas.atlasPages, atlas.layout, sprite);
      if (pixels) for (let row = 0; row < 32; row++) out.set(pixels.subarray(row * 128, (row + 1) * 128), ((y + row) * width + x) * 4);
    }
    return out;
  };
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) return false;
  const picture = context.createImageData(plan.width, plan.height);
  picture.data.set(paintPose(plan, look, read));
  context.putImageData(picture, 0, 0);
  painted?.();
  return true;
}

export function bindOutfits(client: GameClient, atlas: () => SpriteAtlas | null, buttonName?: OutfitPaneOptions['buttonName']) {
  const protocol = client.getProtocol();
  const op = protocol.serverOpcodes.OutfitWindow;
  let close = (): void => {};
  client.getDispatcher().on(op, p => {
    close();
    const remove = openOutfitPane(protocol.outfits.parseWindow(p), {
      // Without the mount: a server also names the one of a player who is on foot.
      paint: (canvas, look, direction) => paintLook(canvas, { ...look, mount: 0 }, direction, atlas()),
      onWear: look => { client.send(protocol.outfits.set(look)); close(); },
      onClose: () => close(),
      buttonName,
    });
    close = () => { remove(); close = () => {}; };
  });
  return { request: () => client.send(protocol.outfits.request()), destroy() { close(); client.getDispatcher().off(op); } };
}
