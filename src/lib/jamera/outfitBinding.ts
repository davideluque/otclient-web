import type { GameClient } from '../net/common/GameClient';
import type { PlayerOutfit } from '../net/common/types';
import type { SpriteAtlas } from '../spriteAtlas';
import { extractSpritePixels } from '../outfitTint';
import { createFigurePainter, cut, figureBox, readableCanvas } from '../outfitFigure';
import { openOutfitPane, type OutfitPaneOptions } from '../outfitPane';
import { Direction } from '../player';
import { paintPose, planPose, type CellReader } from '../webAssets/creaturePoses';

/** The outfit without the empty space around it, for a small picture. */
export function drawPortrait(canvas: HTMLCanvasElement, outfit: PlayerOutfit, atlas: SpriteAtlas, painted?: () => void): void {
  const whole = readableCanvas(canvas);
  paintLook(whole, outfit, Direction.South, atlas, () => {
    const box = figureBox(whole);
    if (!box) return;
    cut(whole, box, canvas);
    canvas.style.display = 'block';
    painted?.();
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
    // Without the mount: a server also names the one of a player who is on foot.
    const paint = createFigurePainter((canvas, look, direction, painted) => paintLook(canvas, { ...look, mount: 0 }, direction, atlas(), painted));
    const remove = openOutfitPane(protocol.outfits.parseWindow(p), {
      paint,
      onWear: look => { client.send(protocol.outfits.set(look)); close(); },
      onClose: () => close(),
      buttonName,
    });
    close = () => { remove(); close = () => {}; };
  });
  return { request: () => client.send(protocol.outfits.request()), destroy() { close(); client.getDispatcher().off(op); } };
}
