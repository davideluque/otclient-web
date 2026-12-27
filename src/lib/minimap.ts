import './ui/gamePanel.css';

/**
 * Minimap — a small canvas (left edge, under the HUD) painting
 * the known tiles around the player from their .dat minimap colors,
 * exactly like the original client's automap. Self-contained component
 * (joystick.ts pattern): the host supplies a color lookup and a center,
 * the component owns DOM/canvas/painting.
 */

export interface MinimapOptions {
  /** 0xRRGGBB for a tile, or null when unknown (painted black). */
  tileColor(x: number, y: number, z: number): number | null;
  /** Current center (the player). */
  getCenter(): { x: number; y: number; z: number };
  /** Called when the corner \u2715 is tapped — the owner flips its open state. */
  onClose?: () => void;
}

export interface MinimapHandle {
  readonly el: HTMLElement;
  /** Repaint from the current world state. */
  refresh(): void;
  setVisible(visible: boolean): void;
  /** Tiles from the player to the edge of the picture. */
  readonly radius: number;
  /** A step nearer (1) or further away (-1); it stays so on this device. */
  zoom(by: 1 | -1): void;
  destroy(): void;
}

/**
 * Tibia's automap colors are indices into the 216-color web-safe cube:
 * r = (i/36)*51, g = ((i/6)%6)*51, b = (i%6)*51.
 */
export function minimapIndexToRgb(index: number): number {
  const i = index & 0xff;
  const r = Math.floor(i / 36) % 6 * 51;
  const g = Math.floor(i / 6) % 6 * 51;
  const b = (i % 6) * 51;
  return (r << 16) | (g << 8) | b;
}

/**
 * From near to far, in tiles to each side. The widest is 127 pixels: from 128 x 129
 * on, Chromium 79 draws on the graphics card, where each repaint waits for the world.
 */
const RADII = [10, 14, 20, 28, 40, 56, 63];
const USUAL = 28;
const zoomKey = 'jamera.minimap.radius';
function savedRadius(): number {
  try { return RADII.find(radius => radius === Number(localStorage.getItem(zoomKey))) ?? USUAL; } catch { return USUAL; }
}

const STYLE_ID = 'minimap-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .minimap {
      /* Left column, under the HUD (top 8, ~50px tall) and the
         status-bar condition row (top 86) — keeps top-right free. */
      position: fixed; top: calc(112*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px))); left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
      border: 1px solid #555; border-radius: calc(8*var(--px));
      background: #000; z-index: 35; overflow: hidden;
      opacity: 0.92;
    }
    .minimap canvas { display: block; image-rendering: pixelated; }
    .minimap .close-btn {
      position: absolute; top: 2px; right: 2px;
      background: rgba(22,22,22,0.7); border: none; border-radius: calc(4*var(--px));
      color: #ccc; font-size: 0.75rem; line-height: 1;
      padding: 2px calc(4*var(--px)); cursor: pointer;
    }
    /* Big screen (#693): larger, framed, at the right, and under every open panel. */
    .tv-layout .minimap {
      top: max(var(--game-inset-top, 0px), calc(20 * var(--gp-u))); left: auto; right: max(var(--game-inset-right, 0px), calc(20 * var(--gp-u)));
      z-index: 18; overflow: visible; opacity: 1; border: 2px solid var(--gp-frame); border-radius: 3px; box-shadow: 0 0 0 1px var(--gp-outline), var(--gp-shadow);
    }
    /* Without a controller the menu button has the corner. Where that can change, the map stays put. */
    html.tv-layout:not(.pad-playing) .minimap, html.tv-layout.computer .minimap { right: calc(56*var(--px) + max(var(--game-inset-right, 0px), 20 * var(--gp-u))); }
    /* On a narrow page the bars need the whole width: the map goes under the menu button. */
    @media (max-width: 600px) {
      html.tv-layout .minimap, html.tv-layout:not(.pad-playing) .minimap, html.tv-layout.computer .minimap { top: calc(56*var(--px) + var(--game-inset-top, 0px)); right: max(var(--game-inset-right, 0px), 8*var(--px)); }
    }
    /* Three pixels a tile on a 1280 wide page. */
    .tv-layout .minimap canvas { width: calc(171 * var(--gp-u)) !important; height: calc(171 * var(--gp-u)) !important; }
    /* You are here: a white cross with a dark edge. */
    .tv-layout .minimap::after {
      content: ""; position: absolute; left: 50%; top: 50%; width: calc(24 * var(--gp-u)); height: calc(24 * var(--gp-u)); margin: calc(-12 * var(--gp-u)) 0 0 calc(-12 * var(--gp-u));
      background: linear-gradient(#fff,#fff) 50% 50%/calc(20 * var(--gp-u)) calc(4 * var(--gp-u)) no-repeat, linear-gradient(#fff,#fff) 50% 50%/calc(4 * var(--gp-u)) calc(20 * var(--gp-u)) no-repeat,
        linear-gradient(#000,#000) 50% 50%/100% calc(8 * var(--gp-u)) no-repeat, linear-gradient(#000,#000) 50% 50%/calc(8 * var(--gp-u)) 100% no-repeat;
    }
  `;
  document.head.appendChild(style);
}

export function createMinimap(opts: MinimapOptions, parent: HTMLElement = document.body): MinimapHandle {
  ensureStyles();
  let radius = savedRadius(), side = 2 * radius + 1;

  const el = document.createElement('div');
  el.className = 'minimap';
  const canvas = document.createElement('canvas');
  // Render 1px per tile, upscale via CSS (pixelated) — the ImageData
  // stays tiny regardless of the on-screen size.
  const size = 85.5; // On a phone; a TV has its own in the style above.
  canvas.style.width = canvas.style.height = `calc(${size}*var(--px))`;
  el.appendChild(canvas);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'close-btn';
  closeBtn.textContent = '\u2715';
  closeBtn.setAttribute('aria-label', 'Close minimap');
  closeBtn.addEventListener('click', () => opts.onClose?.());
  el.appendChild(closeBtn);
  parent.appendChild(el);

  // Keep this small putImageData canvas in CPU memory. A GPU-backed 2D canvas
  // shares the GPU with the WebGL world, and Chrome may block the page until
  // all queued world frames finish before it accepts the next canvas frame.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let image: ImageData | null = null;
  function measure(): void {
    side = 2 * radius + 1;
    canvas.width = canvas.height = side;
    image = ctx?.createImageData(side, side) ?? null;
  }
  measure();

  const refresh = (): void => {
    if (!ctx || !image) return;
    const { x: cx, y: cy, z } = opts.getCenter();
    const px = image.data;
    let i = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const color = opts.tileColor(cx + dx, cy + dy, z);
        const c = color ?? 0x000000;
        px[i++] = (c >> 16) & 0xff;
        px[i++] = (c >> 8) & 0xff;
        px[i++] = c & 0xff;
        px[i++] = 255;
      }
    }
    // Player dot: white with a dark outline so it reads on any ground.
    // Zoomed far out a tile is less than a pixel wide on a phone: three by three then.
    const reach = radius >= 40 ? 1 : 0;
    for (let y = radius - reach; y <= radius + reach; y++) for (let x = radius - reach; x <= radius + reach; x++) px.fill(255, (y * side + x) * 4, (y * side + x) * 4 + 3);
    ctx.putImageData(image, 0, 0);
  };

  function zoom(by: 1 | -1): void {
    const next = RADII[RADII.indexOf(radius) - by];
    if (!next) return;
    radius = next;
    try { localStorage.setItem(zoomKey, String(radius)); } catch { /* This session only. */ }
    measure();
    refresh();
  }
  // By distance, as on the large map: a trackpad sends many small turns.
  let turned = 0;
  el.addEventListener('wheel', event => {
    if (event.ctrlKey || !event.deltaY) return; // The browser's own zoom, and turns to the side.
    event.preventDefault();
    turned += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY / 100 : event.deltaY / 3;
    for (; Math.abs(turned) >= 1; turned -= Math.sign(turned)) zoom(turned < 0 ? 1 : -1);
  }, { passive: false });

  function setVisible(visible: boolean) {
    el.style.display = visible ? 'block' : 'none';
    // Reserve the canvas, its two border pixels, and an 8px gap for the adjacent HUD pane.
    if (visible) parent.style.setProperty('--minimap-clearance', `calc(${size + 8}*var(--px) + 2px)`);
    else parent.style.removeProperty('--minimap-clearance');
    document.documentElement.classList.toggle('no-minimap', !visible);
  }

  refresh();
  setVisible(true);

  return {
    el,
    refresh,
    setVisible,
    get radius() { return radius; },
    zoom,
    destroy: () => {
      parent.style.removeProperty('--minimap-clearance');
      el.remove();
    },
  };
}
