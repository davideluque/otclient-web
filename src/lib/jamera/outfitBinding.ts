import { watchFade } from '../ui/gamePanel';
import type { GameClient } from '../net/common/GameClient';
import type { OutfitWindow, PlayerOutfit } from '../net/common/types';
import type { SpriteAtlas } from '../spriteAtlas';
import { spriteIndex } from '../tileRenderer';
import { extractSpritePixels, tintOutfitSprite } from '../outfitTint';
import { Direction } from '../player';

/** The outfit without the empty space around it, for a small picture. */
export function drawPortrait(canvas: HTMLCanvasElement, outfit: PlayerOutfit, atlas: SpriteAtlas): void {
  // Reading a canvas back stops the game until the graphics chip has finished
  // everything before it. This one never goes there.
  const whole = document.createElement('canvas');
  const context = whole.getContext('2d', { willReadFrequently: true });
  drawOutfit(whole, outfit, atlas, () => {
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

function drawOutfit(canvas: HTMLCanvasElement, outfit: PlayerOutfit, atlas: SpriteAtlas | null, painted?: () => void) {
  if (atlas?.stream) {
    canvas.style.display = atlas.stream.paintCreature(canvas, outfit, Direction.South, painted) ? 'block' : 'none';
    return;
  }
  const fg = atlas?.creatureIndex.get(outfit.lookType)?.frameGroup;
  canvas.style.display = fg ? 'block' : 'none';
  if (!fg || !atlas) return;
  canvas.width = 32 * fg.width;
  canvas.height = 32 * fg.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dir = Math.min(Direction.South,fg.numPatternX - 1);
  for (let y = 0; y < fg.height; y++) for (let x = 0; x < fg.width; x++) {
    const pixels = (layer: number) => extractSpritePixels(atlas.atlasPages,atlas.layout,
      fg.spriteIds[spriteIndex(fg,0,dir,0,layer,y,x)]);
    const base = pixels(0), mask = fg.layers > 1 ? pixels(1) : null;
    if (!base) continue;
    const image = ctx.createImageData(32,32);
    image.data.set(mask ? tintOutfitSprite(base,mask,outfit) : base);
    ctx.putImageData(image,(fg.width-1-x)*32,(fg.height-1-y)*32);
  }
  painted?.();
}

export function bindOutfits(client: GameClient, atlas: () => SpriteAtlas | null) {
  const protocol = client.getProtocol();
  const op = protocol.serverOpcodes.OutfitWindow;
  let panel: HTMLDialogElement | null = null;
  let stopFade = () => {};
  function close() { stopFade(); panel?.remove(); panel = null; }
  function show({current,first,last,canApply}: OutfitWindow) {
    close();
    if (last < first) return;
    const outfit = {...current,lookType:Math.max(first,Math.min(last,current.lookType))};
    panel = document.createElement('dialog');
    panel.setAttribute('aria-label','Change outfit');
    panel.className = 'outfit-dialog gp-panel gp-list';
    panel.style.cssText = 'display:block;margin:auto';
    stopFade = watchFade(panel);
    const title = document.createElement('h2');
    title.className = 'gp-title';
    title.textContent = 'Change outfit';
    const preview = document.createElement('canvas');
    preview.style.cssText = 'width:6em;image-rendering:pixelated;margin:auto';
    panel.append(title,preview);
    const row = (label: string, input: HTMLElement) => {
      const el = document.createElement('label');
      el.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:.35em';
      el.append(label,input);
      panel?.appendChild(el);
    };
    const styles = document.createElement('select');
    styles.className = 'gp-field';
    styles.setAttribute('aria-label','Outfit');
    for (let id = first; id <= last; id++) styles.add(new Option('Style ' + (id-first+1),String(id)));
    styles.disabled = !canApply;
    styles.value = String(outfit.lookType);
    styles.onchange = () => { outfit.lookType = Number(styles.value); drawOutfit(preview,outfit,atlas()); };
    row('Outfit',styles);
    for (const part of ['head','body','legs','feet'] as const) {
      const input = document.createElement('input');
      input.className = 'gp-range';
      input.type = 'range'; input.min = '0'; input.max = '132'; input.value = String(outfit[part]);
      input.disabled = !canApply;
      input.oninput = () => { outfit[part] = Number(input.value); drawOutfit(preview,outfit,atlas()); };
      row(part[0].toUpperCase()+part.slice(1),input);
    }
    const apply = document.createElement('button'), cancel = document.createElement('button');
    apply.className = cancel.className = 'gp-button';
    cancel.style.marginLeft = '8px';
    apply.disabled = !canApply;
    if (!canApply) {
      const reason = document.createElement('p');
      reason.textContent = 'This server outfit is read-only.';
      panel.appendChild(reason);
    }
    apply.textContent = 'Apply';
    cancel.textContent = 'Cancel';
    apply.onclick = () => { client.send(protocol.outfits.set(outfit)); close(); };
    cancel.onclick = close;
    panel.addEventListener('cancel',close);
    panel.append(apply,cancel);
    document.body.appendChild(panel);
    // Keep the dialog's native arrows and shortcuts inside the modal.
    panel.addEventListener('keydown', e => e.stopPropagation());
    panel.showModal();
    drawOutfit(preview,outfit,atlas());
  }
  client.getDispatcher().on(op, p => show(protocol.outfits.parseWindow(p)));
  return {request:() => client.send(protocol.outfits.request()), destroy() { close(); client.getDispatcher().off(op); }};
}

